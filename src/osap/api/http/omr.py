"""Router OMR: descarga proxy legible y puente de conversión PDF → MusicXML (`osap-omr`)."""

from __future__ import annotations

import contextlib
import os
import re
import urllib.parse
from pathlib import Path
from typing import TYPE_CHECKING, Annotated, Any

import requests
from fastapi import APIRouter, File, Form, Header, Query, Request, Response, UploadFile

from src.osap.infrastructure.omr_jobs_store import OmrJobsStore

if TYPE_CHECKING:
    from src.osap.api.contracts import ErrorEnvelope, SuccessEnvelope
    from src.osap.api.http.context import HttpContext


_OMR_SERVICE_URL = os.getenv("OSAP_OMR_URL", "http://127.0.0.1:8010").rstrip("/")
_PDF_PAGES_COUNT_RE = re.compile(
    rb"/Type\s*/Pages\b[^<>]{0,200}?/Count\s+(\d+)|/Count\s+(\d+)[^<>]{0,200}?/Type\s*/Pages\b",
    re.DOTALL,
)
_PDF_PAGE_RE = re.compile(rb"/Type\s*/Page\b(?!s)")
_MAX_PDF_BYTES = 40 * 1024 * 1024  # 40 MB


def _count_pdf_pages(pdf_bytes: bytes) -> int:
    """Cuenta páginas reales de un PDF (<20 ms) sin duplicar revisiones incrementales."""
    # 1. Leer /Count del árbol raíz /Type /Pages (inmune a objetos /Page duplicados en revisiones incrementales)
    counts = [int(a or b) for a, b in _PDF_PAGES_COUNT_RE.findall(pdf_bytes) if (a or b)]
    if counts:
        return max(counts)
    # 2. Fallback con pypdf si está disponible (PDFs con object streams comprimidos)
    try:
        import io

        import pypdf

        return len(pypdf.PdfReader(io.BytesIO(pdf_bytes)).pages)
    except Exception:  # noqa: BLE001
        pass
    # 3. Último recurso: contar /Type /Page
    matches = _PDF_PAGE_RE.findall(pdf_bytes)
    return len(matches) if matches else 1


def _estimate_duration(pages: int) -> dict[str, Any]:
    """Estima tiempo orientativo en CPU (~90-150 s por página con pentagramas)."""
    p = max(1, pages)
    min_min = max(1, round((p * 75) / 60))
    max_min = max(min_min + 1, round((p * 145) / 60))
    return {
        "pages": p,
        "estimated_seconds": p * 110,
        "estimated_minutes_min": min_min,
        "estimated_minutes_max": max_min,
        "warn_long": p > 3,
    }


def _is_subscriber(ctx: Any, user_id: str | None) -> bool:
    """Comprueba si el usuario tiene plan suscriptor / donor activo en el sistema de cuotas."""
    if not user_id:
        return False
    try:
        quota_svc = getattr(ctx.api, "_quota_service", None) or getattr(ctx.api, "quota_service", None)
        if quota_svc is not None and hasattr(quota_svc, "has_active_override"):
            return bool(quota_svc.has_active_override(user_id))
    except Exception:  # noqa: BLE001
        return False
    return False


def build_omr_router(ctx: HttpContext) -> APIRouter:
    from src.osap.api.http import shared as _shared

    router: APIRouter = APIRouter()
    store = OmrJobsStore()

    @router.get(
        "/api/v1/omr/download",
        tags=["Works"],
        summary="Descarga OMR con nombre legible (compositor - título)",
        description=(
            "Proxy de descarga para representaciones OMR conocidas: recibe la URL real "
            "del fichero (storage/R2), la descarga el servidor y la devuelve con "
            "Content-Disposition usando el título de la obra (no el hash). Hosts "
            "permitidos: solo storage propio."
        ),
        response_model=None,
    )
    async def omr_download(
        url: str,
        request: Request,
        title: str | None = None,
        composer: str | None = None,
        response: Response = None,  # type: ignore[assignment]
        authorization: str | None = Header(default=None),
    ) -> Response | ErrorEnvelope:
        # Cuota: misma comprobación que la descarga por representación (no otro bypass).
        user_id, is_admin = _shared._current_identity(ctx, authorization)
        client_ip = _shared._client_ip(request)
        decision = ctx.api.consume_omr_download(
            user_id=user_id,
            ip=client_ip,
            is_admin=is_admin,
            work_id=None,
            resource_id=None,
            fmt=Path(urllib.parse.urlparse(url).path).suffix.lstrip(".") or None,
        )
        if not getattr(decision, "allowed", True):
            limit = getattr(decision, "limit", None)
            _shared._emit_limit_reached(ctx, user_id=user_id, ip=client_ip, limit=limit)
            return ctx.fail(
                429,
                response,
                "QUOTA_EXCEEDED",
                f"Has alcanzado el límite diario de descargas ({limit}/día). "
                "Regístrate o amplía tu plan para seguir descargando.",
            )
        parsed = urllib.parse.urlparse(url)
        allowed = {
            "127.0.0.1",
            "localhost",
            "osap-storage",
            "storage.openmusicrepository.com",
            "cdn.openmusicrepository.com",
        }
        if parsed.scheme not in ("http", "https") or parsed.hostname not in allowed:
            return ctx.fail(400, response, "INVALID_URL", "URL no permitida")
        try:
            upstream = requests.get(
                url,
                timeout=120,
                headers={**_shared._BROWSER_FETCH_HEADERS, **_shared._storage_fetch_headers(ctx, url)},
            )
        except requests.RequestException:
            return ctx.fail(502, response, "UPSTREAM_ERROR", "No se pudo obtener el fichero")
        if upstream.status_code != 200:
            return ctx.fail(502, response, "UPSTREAM_ERROR", "No se pudo obtener el fichero")
        parts = [p for p in (composer, title) if p]
        stem = " - ".join(parts).replace('"', "").strip()
        stem = re.sub(r"[\\/:*?<>|]+", "-", stem).strip() or "obra"
        ext = Path(parsed.path).suffix or ".mxl"
        filename = f"{stem}{ext}"
        encoded = urllib.parse.quote(filename)
        return Response(
            content=upstream.content,
            media_type=upstream.headers.get("content-type") or "application/octet-stream",
            headers={"Content-Disposition": f"attachment; filename*=UTF-8''{encoded}"},
        )

    # --- Conversor PDF -> MusicXML (puente hacia microservicio osap-omr) ------

    @router.get(
        "/api/v1/omr/status",
        tags=["OMR"],
        summary="Estado del servicio OMR y cuota disponible del usuario",
        response_model=None,
    )
    def omr_status(
        request: Request,
        authorization: str | None = Header(default=None),
    ) -> SuccessEnvelope[object]:
        user_id, is_admin = _shared._current_identity(ctx, authorization)
        client_ip = _shared._client_ip(request)
        sub = _is_subscriber(ctx, user_id)
        quota = store.quota_status(
            user_id=user_id, client_ip=client_ip, is_admin=is_admin, is_subscriber=sub
        )

        service_online = False
        queue_pending = 0
        try:
            r = requests.get(f"{_OMR_SERVICE_URL}/v1/health", timeout=3)
            if r.status_code == 200:
                service_online = True
                queue_pending = int(r.json().get("queue_pending", 0))
        except requests.RequestException:
            service_online = False

        return ctx.ok(
            {
                "service_online": service_online,
                "queue_pending": queue_pending,
                "quota": quota.to_dict(),
            }
        )

    @router.post(
        "/api/v1/omr/estimate",
        tags=["OMR"],
        summary="Estima páginas y duración aproximada de un PDF antes de convertirlo",
        response_model=None,
    )
    async def omr_estimate(
        file: Annotated[UploadFile, File(...)],
        response: Response,
    ) -> SuccessEnvelope[object] | ErrorEnvelope:
        data = await file.read()
        if not data or not data[:5].startswith(b"%PDF-"):
            return ctx.fail(422, response, "INVALID_PDF", "El fichero no parece un PDF válido.")
        if len(data) > _MAX_PDF_BYTES:
            return ctx.fail(413, response, "FILE_TOO_LARGE", "El PDF supera el máximo permitido (40 MB).")
        pages = _count_pdf_pages(data)
        return ctx.ok({"filename": file.filename or "partitura.pdf", **_estimate_duration(pages)})

    @router.post(
        "/api/v1/omr/jobs",
        tags=["OMR"],
        summary="Encola una conversión PDF → MusicXML en osap-omr",
        response_model=None,
    )
    async def omr_create_job(
        request: Request,
        response: Response,
        file: Annotated[UploadFile | None, File()] = None,
        source_url: Annotated[str | None, Form()] = None,
        pages: Annotated[str | None, Form()] = None,
        bars_per_system: Annotated[int, Form()] = 0,
        extract_lyrics: Annotated[bool, Form()] = True,
        visual_verify: Annotated[bool, Form()] = True,
        work_id: Annotated[str | None, Form()] = None,
        representation_id: Annotated[str | None, Form()] = None,
        publish_pdf_allowed: Annotated[bool, Form()] = False,
        authorization: str | None = Header(default=None),
    ) -> SuccessEnvelope[object] | ErrorEnvelope:
        user_id, is_admin = _shared._current_identity(ctx, authorization)
        client_ip = _shared._client_ip(request)
        # Usuarios no logados: pueden convertir y descargar 1/día por IP, pero NO incorporar/publicar ni guardar
        if not user_id and not is_admin and publish_pdf_allowed:
            return ctx.fail(
                401,
                response,
                "UNAUTHORIZED",
                "Inicia sesión para poder guardar en tu cuenta o proponer la publicación en OSAP.",
            )

        sub = _is_subscriber(ctx, user_id)
        quota = store.quota_status(
            user_id=user_id, client_ip=client_ip, is_admin=is_admin, is_subscriber=sub
        )
        if not quota.allowed:
            return ctx.fail(
                429,
                response,
                "OMR_QUOTA_EXCEEDED",
                f"Has alcanzado tu cuota diaria de conversiones OMR ({quota.daily_limit}/día). "
                "Inicia sesión (3/día), publica una partitura revisada (+1 crédito gratuito) o suscríbete (10/día).",
            )

        pdf_bytes: bytes
        filename: str
        source_kind: str

        if file is not None:
            pdf_bytes = await file.read()
            filename = file.filename or "partitura.pdf"
            source_kind = "user_upload"
        elif source_url:
            parsed = urllib.parse.urlparse(source_url)
            if parsed.scheme not in ("http", "https"):
                return ctx.fail(400, response, "INVALID_URL", "URL de PDF no válida.")
            try:
                up = requests.get(
                    source_url,
                    timeout=60,
                    headers={**_shared._BROWSER_FETCH_HEADERS, **_shared._storage_fetch_headers(ctx, source_url)},
                )
            except requests.RequestException:
                return ctx.fail(502, response, "UPSTREAM_ERROR", "No se pudo descargar el PDF origen.")
            if up.status_code != 200:
                return ctx.fail(502, response, "UPSTREAM_ERROR", f"Error {up.status_code} al obtener el PDF origen.")
            pdf_bytes = up.content
            filename = Path(parsed.path).name or "obra.pdf"
            source_kind = "catalog_pdf"
        else:
            return ctx.fail(422, response, "MISSING_PDF", "Debes subir un fichero PDF o indicar source_url.")

        if not pdf_bytes or not pdf_bytes[:5].startswith(b"%PDF-"):
            return ctx.fail(422, response, "INVALID_PDF", "El fichero recibido no es un PDF válido.")
        if len(pdf_bytes) > _MAX_PDF_BYTES:
            return ctx.fail(413, response, "FILE_TOO_LARGE", "El PDF supera el máximo permitido (40 MB).")

        est = _estimate_duration(_count_pdf_pages(pdf_bytes))

        try:
            up_omr = requests.post(
                f"{_OMR_SERVICE_URL}/v1/jobs",
                files={"file": (filename, pdf_bytes, "application/pdf")},
                data={
                    "pages": pages or "",
                    "bars_per_system": str(bars_per_system),
                    "extract_lyrics": "true" if extract_lyrics else "false",
                    "visual_verify": "true" if visual_verify else "false",
                },
                timeout=30,
            )
        except requests.RequestException:
            return ctx.fail(
                503,
                response,
                "OMR_SERVICE_UNAVAILABLE",
                "El motor de conversión OMR no está disponible en este momento. Inténtalo en unos minutos.",
            )
        if up_omr.status_code not in (200, 202):
            return ctx.fail(502, response, "OMR_ERROR", f"Error del motor OMR ({up_omr.status_code}).")

        omr_data = up_omr.json()
        job_id = str(omr_data["job_id"])
        job = store.create_job(
            job_id=job_id,
            user_id=user_id,
            source_kind=source_kind,
            filename=filename,
            pages_spec=pages or None,
            work_id=work_id,
            representation_id=representation_id,
            publish_pdf_allowed=publish_pdf_allowed if user_id else False,
            estimated_seconds=int(est["estimated_seconds"]),
        )
        new_quota = store.consume_quota(
            user_id=user_id, client_ip=client_ip, is_admin=is_admin, is_subscriber=sub, job_id=job_id
        )
        return ctx.ok({"job": job, "estimate": est, "quota": new_quota.to_dict()})

    @router.get(
        "/api/v1/omr/jobs",
        tags=["OMR"],
        summary="Lista las conversiones OMR recientes del usuario",
        response_model=None,
    )
    def omr_list_jobs(
        authorization: str | None = Header(default=None),
        limit: int = Query(default=20, ge=1, le=50),
    ) -> SuccessEnvelope[object]:
        user_id, is_admin = _shared._current_identity(ctx, authorization)
        jobs = store.list_jobs(user_id=user_id, is_admin=is_admin, limit=limit)
        return ctx.ok({"items": jobs})

    @router.get(
        "/api/v1/omr/jobs/{job_id}",
        tags=["OMR"],
        summary="Consulta estado y progreso de una conversión OMR",
        response_model=None,
    )
    def omr_get_job(
        job_id: str,
        response: Response,
        authorization: str | None = Header(default=None),
    ) -> SuccessEnvelope[object] | ErrorEnvelope:
        user_id, is_admin = _shared._current_identity(ctx, authorization)
        job = store.get_job(job_id)
        if job is None:
            return ctx.fail(404, response, "NOT_FOUND", "Conversión OMR no encontrada.")
        if not is_admin and job["user_id"] and job["user_id"] != user_id:
            return ctx.fail(403, response, "FORBIDDEN", "No tienes acceso a esta conversión.")

        if job["status"] in ("queued", "running"):
            try:
                r = requests.get(f"{_OMR_SERVICE_URL}/v1/jobs/{job_id}", timeout=5)
                if r.status_code == 200:
                    remote = r.json()
                    updated = store.update_job(
                        job_id,
                        status=str(remote.get("status", job["status"])),
                        pages_total=int(remote.get("pages_total", 0)),
                        pages_done=int(remote.get("pages_done", 0)),
                        summary=remote.get("summary"),
                        error_message=remote.get("error"),
                    )
                    if updated:
                        job = updated
            except requests.RequestException:
                pass
        return ctx.ok(job)

    @router.post(
        "/api/v1/omr/jobs/{job_id}/cancel",
        tags=["OMR"],
        summary="Cancela una conversión OMR en cola o en curso",
        response_model=None,
    )
    def omr_cancel_job(
        job_id: str,
        response: Response,
        authorization: str | None = Header(default=None),
    ) -> SuccessEnvelope[object] | ErrorEnvelope:
        user_id, is_admin = _shared._current_identity(ctx, authorization)
        job = store.get_job(job_id)
        if job is None:
            return ctx.fail(404, response, "NOT_FOUND", "Conversión OMR no encontrada.")
        if not is_admin and job["user_id"] and job["user_id"] != user_id:
            return ctx.fail(403, response, "FORBIDDEN", "No tienes acceso a esta conversión.")
        with contextlib.suppress(requests.RequestException):
            requests.post(f"{_OMR_SERVICE_URL}/v1/jobs/{job_id}/cancel", timeout=5)
        updated = store.update_job(
            job_id,
            status="cancelled",
            error_message="Conversión cancelada por el usuario.",
        )
        return ctx.ok(updated or job)

    @router.get(
        "/api/v1/omr/jobs/{job_id}/musicxml",
        tags=["OMR"],
        summary="Obtiene el MusicXML generado por una conversión OMR",
        response_model=None,
    )
    @router.get(
        "/api/v1/omr/jobs/{job_id}/file/{filename}",
        tags=["OMR"],
        summary="Obtiene el MusicXML generado con extensión explícita (.musicxml) para visores/editores",
        response_model=None,
    )
    def omr_get_musicxml(
        job_id: str,
        response: Response,
        filename: str | None = None,
        download: bool = Query(default=False),
        view: bool = Query(default=False),
        authorization: str | None = Header(default=None),
    ) -> Response | ErrorEnvelope:
        user_id, is_admin = _shared._current_identity(ctx, authorization)
        job = store.get_job(job_id)
        if job is None:
            return ctx.fail(404, response, "NOT_FOUND", "Conversión OMR no encontrada.")
        if not view and not is_admin and job["user_id"] and job["user_id"] != user_id:
            return ctx.fail(403, response, "FORBIDDEN", "No tienes acceso a esta conversión.")
        try:
            r = requests.get(f"{_OMR_SERVICE_URL}/v1/jobs/{job_id}/musicxml", timeout=30)
        except requests.RequestException:
            return ctx.fail(502, response, "OMR_SERVICE_UNAVAILABLE", "No se pudo obtener el MusicXML.")
        if r.status_code != 200:
            return ctx.fail(404, response, "NOT_READY", "El MusicXML aún no está disponible.")
        stem = Path(str(job["filename"])).stem or "partitura"
        headers: dict[str, str] = {}
        if download:
            encoded = urllib.parse.quote(f"{stem}.musicxml")
            headers["Content-Disposition"] = f"attachment; filename*=UTF-8''{encoded}"
        return Response(content=r.content, media_type="application/vnd.recordare.musicxml+xml", headers=headers)

    @router.get(
        "/api/v1/omr/jobs/{job_id}/visual-diff",
        tags=["OMR"],
        summary="Devuelve el Comparador Visual HTML (compás a compás) de la conversión",
        response_model=None,
    )
    def omr_get_visual_diff(
        job_id: str,
        response: Response,
        authorization: str | None = Header(default=None),
    ) -> Response | ErrorEnvelope:
        user_id, is_admin = _shared._current_identity(ctx, authorization)
        job = store.get_job(job_id)
        if job is None:
            return ctx.fail(404, response, "NOT_FOUND", "Conversión OMR no encontrada.")
        if not is_admin and job["user_id"] and job["user_id"] != user_id:
            return ctx.fail(403, response, "FORBIDDEN", "No tienes acceso a esta conversión.")
        try:
            r = requests.get(f"{_OMR_SERVICE_URL}/v1/jobs/{job_id}/visual-diff", timeout=30)
        except requests.RequestException:
            return ctx.fail(502, response, "OMR_SERVICE_UNAVAILABLE", "No se pudo obtener el comparador visual.")
        if r.status_code != 200:
            return ctx.fail(404, response, "NOT_READY", "El comparador visual aún no está disponible.")
        return Response(content=r.content, media_type="text/html; charset=utf-8")

    # --- Adaptador / arreglista automático de partituras (SATB, cámara, orquesta, piano) ---

    @router.get(
        "/api/v1/omr/arrange/presets",
        tags=["OMR"],
        summary="Lista las formaciones disponibles para adaptar una partitura MusicXML",
        response_model=None,
    )
    def omr_arrange_presets() -> SuccessEnvelope[object]:
        try:
            r = requests.get(f"{_OMR_SERVICE_URL}/v1/arrange/presets", timeout=5)
            if r.status_code == 200:
                return ctx.ok({"presets": r.json().get("presets", [])})
        except requests.RequestException:
            pass
        return ctx.ok({"presets": []})

    @router.post(
        "/api/v1/omr/arrange",
        tags=["OMR"],
        summary="Adapta un MusicXML (subido o desde un job OMR) a SATB, SSA, TTBB, cuerdas, vientos, orquesta o piano",
        response_model=None,
    )
    async def omr_arrange(
        response: Response,
        preset: Annotated[str, Form()] = "satb",
        transpose_semitones: Annotated[int, Form()] = 0,
        file: Annotated[UploadFile | None, File()] = None,
        job_id: Annotated[str | None, Form()] = None,
        authorization: str | None = Header(default=None),
    ) -> Response | ErrorEnvelope:
        user_id, is_admin = _shared._current_identity(ctx, authorization)
        if not -12 <= transpose_semitones <= 12:
            return ctx.fail(
                422,
                response,
                "INVALID_TRANSPOSE",
                "La transposición debe estar entre -12 y +12 semitonos.",
            )

        xml_bytes: bytes
        src_filename: str
        if file is not None:
            xml_bytes = await file.read()
            if not xml_bytes:
                return ctx.fail(422, response, "EMPTY_FILE", "El fichero MusicXML está vacío.")
            if len(xml_bytes) > 15 * 1024 * 1024:
                return ctx.fail(413, response, "FILE_TOO_LARGE", "El fichero supera el máximo permitido (15 MB).")
            src_filename = Path(file.filename or "partitura.musicxml").name
        elif job_id:
            job = store.get_job(job_id)
            if job is None:
                return ctx.fail(404, response, "NOT_FOUND", "Conversión OMR no encontrada.")
            if not is_admin and job["user_id"] and job["user_id"] != user_id:
                return ctx.fail(403, response, "FORBIDDEN", "No tienes acceso a esta conversión.")
            try:
                r_xml = requests.get(f"{_OMR_SERVICE_URL}/v1/jobs/{job_id}/musicxml", timeout=30)
            except requests.RequestException:
                return ctx.fail(502, response, "OMR_SERVICE_UNAVAILABLE", "No se pudo obtener el MusicXML del job.")
            if r_xml.status_code != 200:
                return ctx.fail(404, response, "NOT_READY", "El MusicXML de esa conversión aún no está listo.")
            xml_bytes = r_xml.content
            src_filename = f"{Path(str(job['filename'])).stem or 'partitura'}.musicxml"
        else:
            return ctx.fail(
                422,
                response,
                "MISSING_INPUT",
                "Sube un fichero .musicxml/.mxl o selecciona una conversión OMR completada.",
            )

        try:
            upstream = requests.post(
                f"{_OMR_SERVICE_URL}/v1/arrange",
                files={"file": (src_filename, xml_bytes, "application/vnd.recordare.musicxml+xml")},
                data={"preset": preset, "transpose_semitones": str(transpose_semitones)},
                timeout=120,
            )
        except requests.RequestException:
            return ctx.fail(
                503,
                response,
                "OMR_SERVICE_UNAVAILABLE",
                "El servicio de adaptación musical no está disponible en este momento.",
            )

        if upstream.status_code != 200:
            detail = "No se pudo adaptar la partitura."
            with contextlib.suppress(ValueError):
                detail = str(upstream.json().get("detail") or detail)
            return ctx.fail(422, response, "ARRANGE_FAILED", detail)

        stem = Path(src_filename).stem or "partitura"
        trans_tag = f"_{transpose_semitones:+d}st" if transpose_semitones != 0 else ""
        out_name = f"{stem}_{preset}{trans_tag}.musicxml"
        encoded = urllib.parse.quote(out_name)
        passthrough_headers = {
            "Content-Disposition": f"attachment; filename*=UTF-8''{encoded}",
        }
        for hdr in (
            "X-Arrange-Preset",
            "X-Arrange-Mode",
            "X-Arrange-Key",
            "X-Arrange-Parts",
            "X-Arrange-Measures",
            "X-Arrange-Parallels-Avoided",
        ):
            if hdr in upstream.headers:
                passthrough_headers[hdr] = upstream.headers[hdr]

        return Response(
            content=upstream.content,
            media_type="application/vnd.recordare.musicxml+xml",
            headers=passthrough_headers,
        )

    return router
