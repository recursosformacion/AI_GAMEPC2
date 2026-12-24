"""Router OMR: descarga proxy legible y puente de conversión PDF → MusicXML (`osap-omr`)."""

from __future__ import annotations

import contextlib
import hashlib
import hmac
import io
import ipaddress
import json
import os
import re
import secrets
import socket
import time
import urllib.parse
import xml.etree.ElementTree as ET
import zipfile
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
_OMR_VIEW_TOKEN_TTL = 3600  # 1 hora
_OMR_VIEW_KEY_FILE = Path("var") / "omr_view.key"
_OWN_STORAGE_HOSTS = frozenset({
    "storage.openmusicrepository.com",
    "cdn.openmusicrepository.com",
    "app.openmusicrepository.com",
})
_ALLOWED_SOURCE_DOMAINS = (
    "imslp.org",
    "cpdl.org",
    "mutopiaproject.org",
    "archive.org",
    "wikimedia.org",
    "zenodo.org",
    "github.com",
    "raw.githubusercontent.com",
    "bne.es",
    "mdc.csuc.cat",
)


def _detect_omr_media_type(data: bytes) -> str | None:
    """Detecta si el archivo es un PDF o una imagen soportada (JPG/PNG/WebP/TIFF)."""
    if not data:
        return None
    if data[:5].startswith(b"%PDF-"):
        return "application/pdf"
    if len(data) >= 12:
        if data[:3] == b"\xff\xd8\xff":
            return "image/jpeg"
        if data[:8] == b"\x89PNG\r\n\x1a\n":
            return "image/png"
        if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
            return "image/webp"
        if data[:4] in (b"II*\x00", b"MM\x00*"):
            return "image/tiff"
    return None


def _omr_view_secret() -> bytes:
    env_secret = os.getenv("OSAP_OMR_VIEW_SECRET", "").strip()
    if len(env_secret) >= 32:
        return env_secret.encode()
    try:
        _OMR_VIEW_KEY_FILE.parent.mkdir(parents=True, exist_ok=True)
        if _OMR_VIEW_KEY_FILE.exists():
            raw = _OMR_VIEW_KEY_FILE.read_text(encoding="ascii").strip()
            if len(raw) >= 32:
                return raw.encode("ascii")
        key = secrets.token_urlsafe(48)
        try:
            fd = os.open(_OMR_VIEW_KEY_FILE, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
            with os.fdopen(fd, "w", encoding="ascii") as fh:
                fh.write(key)
            return key.encode("ascii")
        except FileExistsError:
            raw = _OMR_VIEW_KEY_FILE.read_text(encoding="ascii").strip()
            if len(raw) >= 32:
                return raw.encode("ascii")
    except OSError:
        pass
    return (os.getenv("OSAP_OIDC_CLIENT_SECRET") or "osap-omr-view-fallback").encode()


def _sign_omr_view_token(job_id: str, ttl_seconds: int = _OMR_VIEW_TOKEN_TTL) -> str:
    exp = int(time.time()) + max(60, int(ttl_seconds))
    sig = hmac.new(_omr_view_secret(), f"{job_id}:{exp}".encode(), hashlib.sha256).hexdigest()[:32]
    return f"{exp}.{sig}"


def _verify_omr_view_token(job_id: str, token: str | None) -> bool:
    if not token or "." not in token:
        return False
    exp_s, sig = token.split(".", 1)
    if not exp_s.isdigit() or not sig:
        return False
    exp = int(exp_s)
    if exp < int(time.time()):
        return False
    expected = hmac.new(_omr_view_secret(), f"{job_id}:{exp}".encode(), hashlib.sha256).hexdigest()[:32]
    return hmac.compare_digest(sig, expected)


def _with_view_token(job: dict[str, Any]) -> dict[str, Any]:
    out = dict(job)
    jid = str(out.get("job_id") or "")
    if jid:
        out["view_token"] = _sign_omr_view_token(jid)
    return out


def _validate_musicxml_payload(data: bytes, filename: str) -> tuple[bool, str, dict[str, int] | None]:
    """Valida sintaxis MusicXML/MXL y contenido musical mínimo (>=1 parte, compás y nota)."""
    if not data:
        return False, "El fichero MusicXML está vacío.", None
    lower = (filename or "").lower()
    is_zip = lower.endswith(".mxl") or data[:4] == b"PK\x03\x04"
    fmt_label = "valid_mxl" if is_zip else "valid_musicxml"
    if is_zip:
        try:
            with zipfile.ZipFile(io.BytesIO(data)) as zf:
                names = zf.namelist()
                if "META-INF/container.xml" not in names:
                    return False, "El archivo .mxl no contiene META-INF/container.xml.", None
                xml_entries = [
                    n for n in names if n.lower().endswith((".xml", ".musicxml")) and not n.startswith("META-INF/")
                ]
                if not xml_entries:
                    return False, "El archivo .mxl no contiene ninguna partitura XML.", None
                root = ET.fromstring(zf.read(xml_entries[0]))
        except (zipfile.BadZipFile, ET.ParseError, KeyError, ValueError):
            return False, "El archivo .mxl está corrupto o no es un MusicXML válido.", None
    else:
        try:
            root = ET.fromstring(data)
        except ET.ParseError:
            return False, "El fichero MusicXML no es un XML bien formado.", None
    tag = root.tag.split("}", 1)[-1]
    if tag not in ("score-partwise", "score-timewise"):
        return False, "El XML no tiene raíz MusicXML (score-partwise / score-timewise).", None
    parts = measures = notes = 0
    for elem in root.iter():
        local = elem.tag.split("}", 1)[-1]
        if local == "part":
            parts += 1
        elif local == "measure":
            measures += 1
        elif local == "note":
            notes += 1
    if parts == 0 or measures == 0 or notes == 0:
        return (
            False,
            "La partitura MusicXML está vacía (debe contener al menos una parte, un compás y una nota).",
            None,
        )
    return True, fmt_label, {"parts": parts, "measures": measures, "notes": notes}


def _is_public_ip(ip_str: str) -> bool:
    ip = ipaddress.ip_address(ip_str)
    return not (
        ip.is_private
        or ip.is_loopback
        or ip.is_link_local
        or ip.is_multicast
        or ip.is_reserved
        or ip.is_unspecified
    )


def _validate_omr_source_url(url: str) -> tuple[bool, bool, str]:
    """Valida `source_url` contra SSRF. Devuelve `(ok, is_own_storage, error_msg)`."""
    parsed = urllib.parse.urlparse(url)
    if parsed.scheme not in ("http", "https"):
        return False, False, "URL de PDF no válida (solo http/https)."
    if parsed.username or parsed.password:
        return False, False, "No se admiten credenciales en la URL."
    host = (parsed.hostname or "").lower().rstrip(".")
    if not host:
        return False, False, "URL sin host válido."
    if parsed.port not in (None, 80, 443):
        return False, False, "Puerto no permitido en la URL."
    if host in _OWN_STORAGE_HOSTS:
        return True, True, ""
    if not any(host == d or host.endswith("." + d) for d in _ALLOWED_SOURCE_DOMAINS):
        return False, False, "Dominio de origen no permitido para descarga directa."
    try:
        port = parsed.port or (443 if parsed.scheme == "https" else 80)
        infos = socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)
    except OSError:
        return False, False, "No se pudo resolver el host de origen."
    if not infos:
        return False, False, "No se pudo resolver el host de origen."
    for info in infos:
        addr = info[4][0]
        if not _is_public_ip(str(addr)):
            return False, False, "Destino interno o privado no permitido."
    return True, False, ""


def _fetch_safe_pdf(ctx: Any, shared_mod: Any, url: str) -> tuple[requests.Response | None, str | None]:
    current = url
    for _ in range(4):
        ok, is_own, err = _validate_omr_source_url(current)
        if not ok:
            return None, err
        headers = dict(shared_mod._BROWSER_FETCH_HEADERS)
        if is_own:
            headers.update(shared_mod._storage_fetch_headers(ctx, current))
        try:
            resp = requests.get(current, timeout=60, headers=headers, allow_redirects=False)
        except requests.RequestException:
            return None, "No se pudo descargar el PDF origen."
        if resp.status_code in (301, 302, 303, 307, 308):
            loc = resp.headers.get("Location")
            if not loc:
                return None, "Redirección inválida al obtener el PDF origen."
            current = urllib.parse.urljoin(current, loc)
            continue
        return resp, None
    return None, "Demasiadas redirecciones al obtener el PDF origen."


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
        summary="Estima páginas y duración aproximada de un PDF o imagen antes de convertirlo",
        response_model=None,
    )
    async def omr_estimate(
        file: Annotated[UploadFile, File(...)],
        response: Response,
    ) -> SuccessEnvelope[object] | ErrorEnvelope:
        data = await file.read()
        media_type = _detect_omr_media_type(data)
        if media_type is None:
            return ctx.fail(
                422,
                response,
                "INVALID_PDF",
                "El fichero no parece un PDF ni una imagen JPG/PNG válida.",
            )
        if len(data) > _MAX_PDF_BYTES:
            return ctx.fail(413, response, "FILE_TOO_LARGE", "El archivo supera el máximo permitido (40 MB).")
        pages = _count_pdf_pages(data) if media_type == "application/pdf" else 1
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
        force_reconvert: Annotated[bool, Form()] = False,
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
            ok_url, _is_own, err_msg = _validate_omr_source_url(source_url)
            if not ok_url:
                return ctx.fail(400, response, "INVALID_URL", err_msg)
            up, fetch_err = _fetch_safe_pdf(ctx, _shared, source_url)
            if up is None:
                code = 400 if fetch_err and "permitid" in fetch_err else 502
                err_code = "INVALID_URL" if code == 400 else "UPSTREAM_ERROR"
                return ctx.fail(code, response, err_code, fetch_err or "No se pudo descargar el PDF origen.")
            if up.status_code != 200:
                return ctx.fail(502, response, "UPSTREAM_ERROR", f"Error {up.status_code} al obtener el PDF origen.")
            pdf_bytes = up.content
            filename = Path(parsed.path).name or "obra.pdf"
            source_kind = "catalog_pdf"
        else:
            return ctx.fail(422, response, "MISSING_PDF", "Debes subir un fichero PDF o indicar source_url.")

        media_type = _detect_omr_media_type(pdf_bytes)
        if media_type is None:
            return ctx.fail(
                422,
                response,
                "INVALID_PDF",
                "El fichero recibido no es un PDF ni una imagen JPG/PNG válida.",
            )
        if len(pdf_bytes) > _MAX_PDF_BYTES:
            return ctx.fail(413, response, "FILE_TOO_LARGE", "El archivo supera el máximo permitido (40 MB).")

        est = _estimate_duration(_count_pdf_pages(pdf_bytes) if media_type == "application/pdf" else 1)

        try:
            up_omr = requests.post(
                f"{_OMR_SERVICE_URL}/v1/jobs",
                files={"file": (filename, pdf_bytes, media_type)},
                data={
                    "pages": pages or "",
                    "bars_per_system": str(bars_per_system),
                    "extract_lyrics": "true" if extract_lyrics else "false",
                    "visual_verify": "true" if visual_verify else "false",
                    "force_reconvert": "true" if force_reconvert else "false",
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
        return ctx.ok({"job": _with_view_token(job), "estimate": est, "quota": new_quota.to_dict()})

    @router.post(
        "/api/v1/omr/jobs/import-musicxml",
        tags=["OMR"],
        summary="Carga un MusicXML (.musicxml/.xml/.mxl) directamente en el taller sin pasar por OMR",
        response_model=None,
    )
    async def omr_import_musicxml_job(
        response: Response,
        file: Annotated[UploadFile, File(...)],
        authorization: str | None = Header(default=None),
    ) -> SuccessEnvelope[object] | ErrorEnvelope:
        user_id, _is_admin = _shared._current_identity(ctx, authorization)
        data = await file.read()
        if not data:
            return ctx.fail(422, response, "EMPTY_FILE", "El archivo está vacío.")
        if len(data) > 25 * 1024 * 1024:
            return ctx.fail(413, response, "FILE_TOO_LARGE", "El archivo supera el máximo permitido (25 MB).")
        filename = file.filename or "partitura.musicxml"
        try:
            up_omr = requests.post(
                f"{_OMR_SERVICE_URL}/v1/jobs/import-musicxml",
                files={"file": (filename, data, file.content_type or "application/octet-stream")},
                timeout=30,
            )
        except requests.RequestException:
            return ctx.fail(503, response, "OMR_SERVICE_UNAVAILABLE", "El servicio OMR no está disponible.")
        if up_omr.status_code != 200:
            detail = ""
            with contextlib.suppress(Exception):
                detail = str(up_omr.json().get("detail", ""))
            return ctx.fail(422, response, "INVALID_MUSICXML", detail or "No se pudo leer el archivo MusicXML/MXL.")
        omr_data = up_omr.json()
        job_id = str(omr_data["job_id"])
        job = store.create_job(
            job_id=job_id,
            user_id=user_id,
            source_kind="musicxml_import",
            filename=filename,
            pages_spec=None,
            work_id=None,
            representation_id=None,
            publish_pdf_allowed=False,
            estimated_seconds=1,
        )
        updated = store.update_job(
            job_id,
            status="ready",
            pages_total=0,
            pages_done=0,
            summary=omr_data.get("summary"),
        )
        return ctx.ok({"job": _with_view_token(updated or job)})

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
        jobs = [_with_view_token(j) for j in store.list_jobs(user_id=user_id, is_admin=is_admin, limit=limit)]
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
        return ctx.ok(_with_view_token(job))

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
        vt: str | None = Query(default=None),
        authorization: str | None = Header(default=None),
    ) -> Response | ErrorEnvelope:
        user_id, is_admin = _shared._current_identity(ctx, authorization)
        job = store.get_job(job_id)
        if job is None:
            return ctx.fail(404, response, "NOT_FOUND", "Conversión OMR no encontrada.")
        valid_vt = _verify_omr_view_token(job_id, vt)
        if not valid_vt and not is_admin and job["user_id"] and job["user_id"] != user_id:
            return ctx.fail(403, response, "FORBIDDEN", "No tienes acceso a esta conversión.")
        try:
            r = requests.get(f"{_OMR_SERVICE_URL}/v1/jobs/{job_id}/musicxml", timeout=30)
        except requests.RequestException:
            return ctx.fail(502, response, "OMR_SERVICE_UNAVAILABLE", "No se pudo obtener el MusicXML.")
        if r.status_code != 200:
            return ctx.fail(404, response, "NOT_READY", "El MusicXML aún no está disponible.")
        stem = Path(str(job["filename"])).stem or "partitura"
        headers: dict[str, str] = {"X-Content-Type-Options": "nosniff"}
        if download:
            encoded = urllib.parse.quote(f"{stem}.musicxml")
            headers["Content-Disposition"] = f"attachment; filename*=UTF-8''{encoded}"
        return Response(content=r.content, media_type="application/xml; charset=utf-8", headers=headers)

    @router.put(
        "/api/v1/omr/jobs/{job_id}/musicxml",
        tags=["OMR"],
        summary="Guarda una versión modificada (p. ej. editada en MuseEncore) como MusicXML activo del trabajo",
        response_model=None,
    )
    async def omr_put_musicxml(
        job_id: str,
        response: Response,
        file: Annotated[UploadFile, File(...)],
        authorization: str | None = Header(default=None),
    ) -> SuccessEnvelope[object] | ErrorEnvelope:
        user_id, is_admin = _shared._current_identity(ctx, authorization)
        job = store.get_job(job_id)
        if job is None:
            return ctx.fail(404, response, "NOT_FOUND", "Conversión OMR no encontrada.")
        if not is_admin and job["user_id"] and job["user_id"] != user_id:
            return ctx.fail(403, response, "FORBIDDEN", "No tienes acceso a esta conversión.")
        xml_bytes = await file.read()
        if not xml_bytes or (b"<score-partwise" not in xml_bytes and b"<score-timewise" not in xml_bytes):
            return ctx.fail(422, response, "INVALID_MUSICXML", "El fichero no es un MusicXML válido.")
        try:
            r = requests.put(
                f"{_OMR_SERVICE_URL}/v1/jobs/{job_id}/musicxml",
                files={"file": (file.filename or "edited.musicxml", xml_bytes, "application/xml")},
                timeout=30,
            )
        except requests.RequestException:
            return ctx.fail(502, response, "OMR_SERVICE_UNAVAILABLE", "No se pudo guardar la edición en OMR.")
        if r.status_code != 200:
            return ctx.fail(422, response, "SAVE_FAILED", "No se pudo guardar el MusicXML editado.")
        summary = dict(job.get("summary") or {})
        summary["edited"] = True
        updated = store.update_job(job_id, summary=summary)
        return ctx.ok(_with_view_token(updated or job))

    @router.post(
        "/api/v1/omr/jobs/{job_id}/deep-study",
        tags=["OMR"],
        summary="Lanza el Estudio Profundo (Fase 2) sobre los pentagramas con incidencias del mismo trabajo",
        response_model=None,
    )
    def omr_deep_study_job(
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
        try:
            r = requests.post(f"{_OMR_SERVICE_URL}/v1/jobs/{job_id}/deep-study", timeout=15)
        except requests.RequestException:
            return ctx.fail(502, response, "OMR_SERVICE_UNAVAILABLE", "El servicio OMR no responde.")
        if r.status_code not in (200, 202):
            detail = "No se pudo iniciar el estudio profundo."
            with contextlib.suppress(ValueError):
                detail = str(r.json().get("detail") or detail)
            return ctx.fail(409, response, "DEEP_STUDY_UNAVAILABLE", detail)
        updated = store.update_job(job_id, status="running", error_message=None)
        return ctx.ok(_with_view_token(updated or job))

    @router.get(
        "/api/v1/omr/jobs/{job_id}/rendered-pdf",
        tags=["OMR"],
        summary="Exporta a PDF limpio la partitura convertida (o su última versión editada en MuseEncore)",
        response_model=None,
    )
    def omr_get_rendered_pdf(
        job_id: str,
        response: Response,
        download: bool = Query(default=True),
        vt: str | None = Query(default=None),
        authorization: str | None = Header(default=None),
    ) -> Response | ErrorEnvelope:
        user_id, is_admin = _shared._current_identity(ctx, authorization)
        job = store.get_job(job_id)
        if job is None:
            return ctx.fail(404, response, "NOT_FOUND", "Conversión OMR no encontrada.")
        valid_vt = _verify_omr_view_token(job_id, vt)
        if not valid_vt and not is_admin and job["user_id"] and job["user_id"] != user_id:
            return ctx.fail(403, response, "FORBIDDEN", "No tienes acceso a esta conversión.")
        try:
            r = requests.get(f"{_OMR_SERVICE_URL}/v1/jobs/{job_id}/rendered-pdf", timeout=60)
        except requests.RequestException:
            return ctx.fail(502, response, "OMR_SERVICE_UNAVAILABLE", "No se pudo generar el PDF.")
        if r.status_code != 200:
            return ctx.fail(404, response, "NOT_READY", "El PDF aún no está disponible.")
        stem = Path(str(job["filename"])).stem or "partitura"
        headers: dict[str, str] = {"X-Content-Type-Options": "nosniff"}
        if download:
            encoded = urllib.parse.quote(f"{stem}.pdf")
            headers["Content-Disposition"] = f"attachment; filename*=UTF-8''{encoded}"
        return Response(content=r.content, media_type="application/pdf", headers=headers)

    @router.get(
        "/api/v1/omr/jobs/{job_id}/unrolled/{filename}",
        tags=["OMR"],
        summary="Devuelve el MusicXML entero (repeticiones, casillas 1ª/2ª y D.C./D.S. desplegadas)",
        response_model=None,
    )
    @router.get(
        "/api/v1/omr/jobs/{job_id}/unrolled-musicxml",
        tags=["OMR"],
        summary="Devuelve el MusicXML entero (repeticiones desplegadas) para descarga",
        response_model=None,
    )
    def omr_get_unrolled_musicxml(
        job_id: str,
        response: Response,
        filename: str | None = None,
        download: bool = Query(default=False),
        vt: str | None = Query(default=None),
        authorization: str | None = Header(default=None),
    ) -> Response | ErrorEnvelope:
        user_id, is_admin = _shared._current_identity(ctx, authorization)
        job = store.get_job(job_id)
        if job is None:
            return ctx.fail(404, response, "NOT_FOUND", "Conversión OMR no encontrada.")
        valid_vt = _verify_omr_view_token(job_id, vt)
        if not valid_vt and not is_admin and job["user_id"] and job["user_id"] != user_id:
            return ctx.fail(403, response, "FORBIDDEN", "No tienes acceso a esta conversión.")
        try:
            r = requests.get(f"{_OMR_SERVICE_URL}/v1/jobs/{job_id}/unrolled-musicxml", timeout=45)
        except requests.RequestException:
            return ctx.fail(502, response, "OMR_SERVICE_UNAVAILABLE", "No se pudo desplegar la partitura.")
        if r.status_code != 200:
            return ctx.fail(404, response, "NOT_READY", "La partitura entera aún no está disponible.")
        stem = Path(str(job["filename"])).stem or "partitura"
        headers: dict[str, str] = {"X-Content-Type-Options": "nosniff"}
        for hdr in ("X-Unroll-Original-Measures", "X-Unroll-Expanded-Measures", "X-Unroll-Changed"):
            if hdr in r.headers:
                headers[hdr] = r.headers[hdr]
        if download:
            encoded = urllib.parse.quote(f"{stem}_entera.musicxml")
            headers["Content-Disposition"] = f"attachment; filename*=UTF-8''{encoded}"
        return Response(content=r.content, media_type="application/xml; charset=utf-8", headers=headers)

    @router.get(
        "/api/v1/omr/jobs/{job_id}/unrolled-pdf",
        tags=["OMR"],
        summary="Exporta a PDF la partitura entera (con todas las repeticiones y casillas desplegadas)",
        response_model=None,
    )
    def omr_get_unrolled_pdf(
        job_id: str,
        response: Response,
        download: bool = Query(default=True),
        vt: str | None = Query(default=None),
        authorization: str | None = Header(default=None),
    ) -> Response | ErrorEnvelope:
        user_id, is_admin = _shared._current_identity(ctx, authorization)
        job = store.get_job(job_id)
        if job is None:
            return ctx.fail(404, response, "NOT_FOUND", "Conversión OMR no encontrada.")
        valid_vt = _verify_omr_view_token(job_id, vt)
        if not valid_vt and not is_admin and job["user_id"] and job["user_id"] != user_id:
            return ctx.fail(403, response, "FORBIDDEN", "No tienes acceso a esta conversión.")
        try:
            r = requests.get(f"{_OMR_SERVICE_URL}/v1/jobs/{job_id}/unrolled-pdf", timeout=90)
        except requests.RequestException:
            return ctx.fail(502, response, "OMR_SERVICE_UNAVAILABLE", "No se pudo generar el PDF entero.")
        if r.status_code != 200:
            return ctx.fail(404, response, "NOT_READY", "El PDF entero aún no está disponible.")
        stem = Path(str(job["filename"])).stem or "partitura"
        headers: dict[str, str] = {"X-Content-Type-Options": "nosniff"}
        if download:
            encoded = urllib.parse.quote(f"{stem}_entera.pdf")
            headers["Content-Disposition"] = f"attachment; filename*=UTF-8''{encoded}"
        return Response(content=r.content, media_type="application/pdf", headers=headers)

    @router.get(
        "/api/v1/omr/jobs/{job_id}/audio/parts",
        tags=["OMR"],
        summary="Lista las voces/partes disponibles para síntesis vocal de ensayo",
        response_model=None,
    )
    def omr_get_audio_parts(
        job_id: str,
        response: Response,
        vt: str | None = Query(default=None),
        authorization: str | None = Header(default=None),
    ) -> SuccessEnvelope[object] | ErrorEnvelope:
        user_id, is_admin = _shared._current_identity(ctx, authorization)
        job = store.get_job(job_id)
        if job is None:
            return ctx.fail(404, response, "NOT_FOUND", "Conversión OMR no encontrada.")
        valid_vt = _verify_omr_view_token(job_id, vt)
        if not valid_vt and not is_admin and job["user_id"] and job["user_id"] != user_id:
            return ctx.fail(403, response, "FORBIDDEN", "No tienes acceso a esta conversión.")
        try:
            r = requests.get(f"{_OMR_SERVICE_URL}/v1/jobs/{job_id}/audio/parts", timeout=20)
        except requests.RequestException:
            return ctx.fail(502, response, "OMR_SERVICE_UNAVAILABLE", "No se pudieron listar las voces.")
        if r.status_code != 200:
            return ctx.fail(404, response, "NOT_READY", "El MusicXML aún no está listo.")
        return ctx.ok(r.json())

    @router.get(
        "/api/v1/omr/jobs/{job_id}/audio",
        tags=["OMR"],
        summary="Genera audio de ensayo con voces cantando la letra (Tutti, voz destacada o solo)",
        response_model=None,
    )
    def omr_get_audio(
        job_id: str,
        response: Response,
        mode: str = Query(default="tutti"),
        part_index: int | None = Query(default=None, ge=1),
        unrolled: bool = Query(default=False),
        audio_format: str = Query(default="mp3", alias="format"),
        bpm: float | None = Query(default=None, ge=30.0, le=220.0),
        engine: str = Query(default="auto"),
        download: bool = Query(default=False),
        vt: str | None = Query(default=None),
        authorization: str | None = Header(default=None),
    ) -> Response | ErrorEnvelope:
        user_id, is_admin = _shared._current_identity(ctx, authorization)
        job = store.get_job(job_id)
        if job is None:
            return ctx.fail(404, response, "NOT_FOUND", "Conversión OMR no encontrada.")
        valid_vt = _verify_omr_view_token(job_id, vt)
        if not valid_vt and not is_admin and job["user_id"] and job["user_id"] != user_id:
            return ctx.fail(403, response, "FORBIDDEN", "No tienes acceso a esta conversión.")
        params: dict[str, Any] = {
            "mode": mode,
            "unrolled": "true" if unrolled else "false",
            "format": audio_format,
            "engine": engine,
        }
        if part_index is not None:
            params["part_index"] = part_index
        if bpm is not None:
            params["bpm"] = bpm
        try:
            r = requests.get(f"{_OMR_SERVICE_URL}/v1/jobs/{job_id}/audio", params=params, timeout=420)
        except requests.RequestException:
            return ctx.fail(502, response, "OMR_SERVICE_UNAVAILABLE", "No se pudo sintetizar el audio.")
        if r.status_code != 200:
            return ctx.fail(404, response, "NOT_READY", "No se pudo generar el audio de ensayo.")
        ct = r.headers.get("content-type", "audio/mpeg")
        ext = "wav" if "wav" in ct else "mp3"
        stem = Path(str(job["filename"])).stem or "partitura"
        suffix = f"_{mode}" + (f"_p{part_index}" if part_index else "") + ("_entera" if unrolled else "")
        headers: dict[str, str] = {"X-Content-Type-Options": "nosniff"}
        for hdr in ("X-Vocal-Engine", "X-Vocal-Credit"):
            if hdr in r.headers:
                headers[hdr] = r.headers[hdr]
        if download:
            encoded = urllib.parse.quote(f"{stem}{suffix}.{ext}")
            headers["Content-Disposition"] = f"attachment; filename*=UTF-8''{encoded}"
        return Response(content=r.content, media_type=ct, headers=headers)

    @router.get(
        "/api/v1/omr/jobs/{job_id}/score-svg",
        tags=["OMR"],
        summary="Devuelve la partitura en SVG (Verovio) con tiempos por compás para cursor sincronizado al audio",
        response_model=None,
    )
    def omr_get_score_svg(
        job_id: str,
        response: Response,
        unrolled: bool = Query(default=False),
        bpm: float | None = Query(default=None, ge=30.0, le=220.0),
        layout: str = Query(default="ribbon"),
        vt: str | None = Query(default=None),
        authorization: str | None = Header(default=None),
    ) -> SuccessEnvelope[object] | ErrorEnvelope:
        user_id, is_admin = _shared._current_identity(ctx, authorization)
        job = store.get_job(job_id)
        if job is None:
            return ctx.fail(404, response, "NOT_FOUND", "Conversión OMR no encontrada.")
        valid_vt = _verify_omr_view_token(job_id, vt)
        if not valid_vt and not is_admin and job["user_id"] and job["user_id"] != user_id:
            return ctx.fail(403, response, "FORBIDDEN", "No tienes acceso a esta conversión.")
        params: dict[str, Any] = {
            "unrolled": "true" if unrolled else "false",
            "layout": "pages" if layout == "pages" else "ribbon",
        }
        if bpm is not None:
            params["bpm"] = bpm
        try:
            r = requests.get(f"{_OMR_SERVICE_URL}/v1/jobs/{job_id}/score-svg", params=params, timeout=45)
        except requests.RequestException:
            return ctx.fail(502, response, "OMR_SERVICE_UNAVAILABLE", "No se pudo renderizar la partitura.")
        if r.status_code != 200:
            return ctx.fail(404, response, "NOT_READY", "La partitura SVG aún no está disponible.")
        return ctx.ok(r.json())

    @router.get(
        "/api/v1/omr/jobs/{job_id}/review",
        tags=["OMR"],
        summary="Ejecuta la revisión musical inteligente (ritmo, tesituras, armonía activa, letra)",
        response_model=None,
    )
    def omr_get_review(
        job_id: str,
        response: Response,
        classical_counterpoint: bool = Query(default=False),
        vt: str | None = Query(default=None),
        authorization: str | None = Header(default=None),
    ) -> SuccessEnvelope[object] | ErrorEnvelope:
        user_id, is_admin = _shared._current_identity(ctx, authorization)
        job = store.get_job(job_id)
        if job is None:
            return ctx.fail(404, response, "NOT_FOUND", "Conversión OMR no encontrada.")
        valid_vt = _verify_omr_view_token(job_id, vt)
        if not valid_vt and not is_admin and job["user_id"] and job["user_id"] != user_id:
            return ctx.fail(403, response, "FORBIDDEN", "No tienes acceso a esta conversión.")
        try:
            r = requests.get(
                f"{_OMR_SERVICE_URL}/v1/jobs/{job_id}/review",
                params={"classical_counterpoint": "true" if classical_counterpoint else "false"},
                timeout=30,
            )
        except requests.RequestException:
            return ctx.fail(502, response, "OMR_SERVICE_UNAVAILABLE", "No se pudo revisar la partitura.")
        if r.status_code != 200:
            return ctx.fail(404, response, "NOT_READY", "La partitura aún no está lista para revisión.")
        return ctx.ok(r.json())

    @router.get(
        "/api/v1/omr/jobs/{job_id}/confidence-map",
        tags=["OMR"],
        summary="Devuelve el mapa de confianza por compás y voz en 3 ejes (óptico, rítmico, armónico)",
        response_model=None,
    )
    def omr_get_confidence_map(
        job_id: str,
        response: Response,
        classical_counterpoint: bool = Query(default=False),
        vt: str | None = Query(default=None),
        authorization: str | None = Header(default=None),
    ) -> SuccessEnvelope[object] | ErrorEnvelope:
        user_id, is_admin = _shared._current_identity(ctx, authorization)
        job = store.get_job(job_id)
        if job is None:
            return ctx.fail(404, response, "NOT_FOUND", "Conversión OMR no encontrada.")
        valid_vt = _verify_omr_view_token(job_id, vt)
        if not valid_vt and not is_admin and job["user_id"] and job["user_id"] != user_id:
            return ctx.fail(403, response, "FORBIDDEN", "No tienes acceso a esta conversión.")
        try:
            r = requests.get(
                f"{_OMR_SERVICE_URL}/v1/jobs/{job_id}/confidence-map",
                params={"classical_counterpoint": "true" if classical_counterpoint else "false"},
                timeout=30,
            )
        except requests.RequestException:
            return ctx.fail(502, response, "OMR_SERVICE_UNAVAILABLE", "No se pudo cargar el mapa de confianza.")
        if r.status_code != 200:
            return ctx.fail(404, response, "NOT_READY", "El mapa de confianza aún no está disponible.")
        return ctx.ok(r.json())

    @router.get(
        "/api/v1/omr/jobs/{job_id}/measure-audio",
        tags=["OMR"],
        summary="Genera un clip rápido de audio (±1 compás) para comparar de oído un compás sospechoso",
        response_model=None,
    )
    def omr_get_measure_audio(
        job_id: str,
        response: Response,
        measure: int = Query(..., ge=1),
        part_index: int | None = Query(default=None, ge=1),
        mode: str = Query(default="focus"),
        context: int = Query(default=1, ge=0, le=3),
        vt: str | None = Query(default=None),
        authorization: str | None = Header(default=None),
    ) -> Response | ErrorEnvelope:
        user_id, is_admin = _shared._current_identity(ctx, authorization)
        job = store.get_job(job_id)
        if job is None:
            return ctx.fail(404, response, "NOT_FOUND", "Conversión OMR no encontrada.")
        valid_vt = _verify_omr_view_token(job_id, vt)
        if not valid_vt and not is_admin and job["user_id"] and job["user_id"] != user_id:
            return ctx.fail(403, response, "FORBIDDEN", "No tienes acceso a esta conversión.")
        params: dict[str, Any] = {"measure": measure, "mode": mode, "context": context}
        if part_index is not None:
            params["part_index"] = part_index
        try:
            r = requests.get(
                f"{_OMR_SERVICE_URL}/v1/jobs/{job_id}/measure-audio",
                params=params,
                timeout=30,
            )
        except requests.RequestException:
            return ctx.fail(502, response, "OMR_SERVICE_UNAVAILABLE", "No se pudo sintetizar el clip de audio.")
        if r.status_code != 200:
            return ctx.fail(404, response, "NOT_READY", "El clip de audio aún no está disponible.")
        media = r.headers.get("content-type", "audio/mpeg")
        return Response(content=r.content, media_type=media)

    @router.get(
        "/api/v1/omr/jobs/{job_id}/video",
        tags=["OMR"],
        summary="Genera un vídeo MP4 HD con partitura completa sincronizada, voz resaltada y audio coral",
        response_model=None,
    )
    def omr_get_video(
        job_id: str,
        response: Response,
        mode: str = Query(default="focus"),
        part_index: int | None = Query(default=None, ge=1),
        unrolled: bool = Query(default=False),
        bpm: float | None = Query(default=None, ge=30.0, le=220.0),
        layout: str = Query(default="ribbon"),
        author_name: str | None = Query(default=None),
        vt: str | None = Query(default=None),
        authorization: str | None = Header(default=None),
    ) -> Response | ErrorEnvelope:
        user_id, is_admin = _shared._current_identity(ctx, authorization)
        job = store.get_job(job_id)
        if job is None:
            return ctx.fail(404, response, "NOT_FOUND", "Conversión OMR no encontrada.")
        valid_vt = _verify_omr_view_token(job_id, vt)
        if not valid_vt and not is_admin and job["user_id"] and job["user_id"] != user_id:
            return ctx.fail(403, response, "FORBIDDEN", "No tienes acceso a esta conversión.")
        params: dict[str, Any] = {"mode": mode, "unrolled": "true" if unrolled else "false"}
        if part_index is not None:
            params["part_index"] = part_index
        if bpm is not None:
            params["bpm"] = bpm
        if author_name and author_name.strip():
            params["author_name"] = author_name.strip()[:80]
        try:
            r = requests.get(f"{_OMR_SERVICE_URL}/v1/jobs/{job_id}/video", params=params, timeout=480)
        except requests.RequestException:
            return ctx.fail(502, response, "OMR_SERVICE_UNAVAILABLE", "No se pudo generar el vídeo MP4.")
        if r.status_code != 200:
            return ctx.fail(404, response, "NOT_READY", "No se pudo generar el vídeo de ensayo.")
        stem = Path(str(job["filename"])).stem or "partitura"
        suffix = f"_{mode}" + (f"_v{part_index}" if part_index else "") + ("_entera" if unrolled else "")
        encoded = urllib.parse.quote(f"{stem}{suffix}.mp4")
        return Response(
            content=r.content,
            media_type="video/mp4",
            headers={
                "X-Content-Type-Options": "nosniff",
                "Content-Disposition": f"attachment; filename*=UTF-8''{encoded}",
            },
        )

    @router.get(
        "/api/v1/omr/jobs/{job_id}/videos-pack",
        tags=["OMR"],
        summary="Genera un ZIP con los vídeos MP4 de ensayo para todas las voces + Tutti",
        response_model=None,
    )
    def omr_get_videos_pack(
        job_id: str,
        response: Response,
        unrolled: bool = Query(default=False),
        bpm: float | None = Query(default=None, ge=30.0, le=220.0),
        include_tutti: bool = Query(default=True),
        author_name: str | None = Query(default=None),
        vt: str | None = Query(default=None),
        authorization: str | None = Header(default=None),
    ) -> Response | ErrorEnvelope:
        user_id, is_admin = _shared._current_identity(ctx, authorization)
        job = store.get_job(job_id)
        if job is None:
            return ctx.fail(404, response, "NOT_FOUND", "Conversión OMR no encontrada.")
        valid_vt = _verify_omr_view_token(job_id, vt)
        if not valid_vt and not is_admin and job["user_id"] and job["user_id"] != user_id:
            return ctx.fail(403, response, "FORBIDDEN", "No tienes acceso a esta conversión.")
        params: dict[str, Any] = {
            "unrolled": "true" if unrolled else "false",
            "include_tutti": "true" if include_tutti else "false",
        }
        if bpm is not None:
            params["bpm"] = bpm
        if author_name and author_name.strip():
            params["author_name"] = author_name.strip()[:80]
        try:
            r = requests.get(f"{_OMR_SERVICE_URL}/v1/jobs/{job_id}/videos-pack", params=params, timeout=600)
        except requests.RequestException:
            return ctx.fail(502, response, "OMR_SERVICE_UNAVAILABLE", "No se pudo generar el pack de vídeos.")
        if r.status_code != 200:
            return ctx.fail(404, response, "NOT_READY", "No se pudo generar el pack de vídeos de ensayo.")
        stem = Path(str(job["filename"])).stem or "partitura"
        encoded = urllib.parse.quote(f"{stem}_videos_voces.zip")
        return Response(
            content=r.content,
            media_type="application/zip",
            headers={
                "X-Content-Type-Options": "nosniff",
                "Content-Disposition": f"attachment; filename*=UTF-8''{encoded}",
            },
        )

    @router.post(
        "/api/v1/omr/jobs/{job_id}/save-private",
        tags=["OMR"],
        summary="Guarda el trabajo OMR en el área privada del usuario sin compartirlo con OSAP",
        response_model=None,
    )
    def omr_save_private_job(
        job_id: str,
        response: Response,
        authorization: str | None = Header(default=None),
    ) -> SuccessEnvelope[object] | ErrorEnvelope:
        user_id, is_admin = _shared._current_identity(ctx, authorization)
        if not user_id:
            return ctx.fail(401, response, "UNAUTHORIZED", "Inicia sesión para guardar trabajos en tu área privada.")
        job = store.get_job(job_id)
        if job is None:
            return ctx.fail(404, response, "NOT_FOUND", "Conversión OMR no encontrada.")
        if not is_admin and job["user_id"] and job["user_id"] != user_id:
            return ctx.fail(403, response, "FORBIDDEN", "No tienes acceso a esta conversión.")
        summary = dict(job.get("summary") or {})
        summary["saved_private"] = True
        updated = store.update_job(job_id, summary=summary)
        return ctx.ok(_with_view_token(updated or job))

    @router.delete(
        "/api/v1/omr/jobs/{job_id}",
        tags=["OMR"],
        summary="Elimina una conversión OMR del historial de recientes del usuario",
        response_model=None,
    )
    def omr_delete_job(
        job_id: str,
        response: Response,
        authorization: str | None = Header(default=None),
    ) -> SuccessEnvelope[object] | ErrorEnvelope:
        user_id, is_admin = _shared._current_identity(ctx, authorization)
        if not user_id:
            return ctx.fail(401, response, "UNAUTHORIZED", "Inicia sesión para eliminar conversiones de tu historial.")
        job = store.get_job(job_id)
        if job is None:
            return ctx.ok({"deleted": False, "job_id": job_id})
        if not is_admin and job["user_id"] and job["user_id"] != user_id:
            return ctx.fail(403, response, "FORBIDDEN", "No tienes acceso a esta conversión.")
        deleted = store.delete_job(job_id)
        return ctx.ok({"deleted": deleted, "job_id": job_id})

    @router.get(
        "/api/v1/omr/jobs/{job_id}/measure",
        tags=["OMR"],
        summary="Lee las notas y silencios de un compás concreto para el corrector rápido",
        response_model=None,
    )
    def omr_get_measure(
        job_id: str,
        response: Response,
        part_index: int = Query(..., ge=1),
        measure_number: int = Query(..., ge=0),
        vt: str | None = Query(default=None),
        authorization: str | None = Header(default=None),
    ) -> SuccessEnvelope[object] | ErrorEnvelope:
        user_id, is_admin = _shared._current_identity(ctx, authorization)
        job = store.get_job(job_id)
        if job is None:
            return ctx.fail(404, response, "NOT_FOUND", "Conversión OMR no encontrada.")
        valid_vt = _verify_omr_view_token(job_id, vt)
        if not valid_vt and not is_admin and job["user_id"] and job["user_id"] != user_id:
            return ctx.fail(403, response, "FORBIDDEN", "No tienes acceso a esta conversión.")
        try:
            r = requests.get(
                f"{_OMR_SERVICE_URL}/v1/jobs/{job_id}/measure",
                params={"part_index": part_index, "measure_number": measure_number},
                timeout=15,
            )
        except requests.RequestException:
            return ctx.fail(502, response, "OMR_SERVICE_UNAVAILABLE", "No se pudo leer el compás.")
        if r.status_code != 200:
            detail = "Compás no disponible."
            with contextlib.suppress(ValueError):
                detail = str(r.json().get("detail") or detail)
            return ctx.fail(r.status_code, response, "MEASURE_ERROR", detail)
        return ctx.ok(r.json())

    @router.patch(
        "/api/v1/omr/jobs/{job_id}/measure",
        tags=["OMR"],
        summary="Aplica una corrección puntual de notas/duraciones/letra a un compás y devuelve su vista Verovio",
        response_model=None,
    )
    async def omr_patch_measure(
        job_id: str,
        request: Request,
        response: Response,
        vt: str | None = Query(default=None),
        authorization: str | None = Header(default=None),
    ) -> SuccessEnvelope[object] | ErrorEnvelope:
        user_id, is_admin = _shared._current_identity(ctx, authorization)
        job = store.get_job(job_id)
        if job is None:
            return ctx.fail(404, response, "NOT_FOUND", "Conversión OMR no encontrada.")
        valid_vt = _verify_omr_view_token(job_id, vt)
        if not valid_vt and not is_admin and job["user_id"] and job["user_id"] != user_id:
            return ctx.fail(403, response, "FORBIDDEN", "No tienes acceso a esta conversión.")
        try:
            body = await request.json()
        except Exception:
            return ctx.fail(422, response, "INVALID_JSON", "Cuerpo JSON inválido.")
        try:
            r = requests.patch(f"{_OMR_SERVICE_URL}/v1/jobs/{job_id}/measure", json=body, timeout=30)
        except requests.RequestException:
            return ctx.fail(502, response, "OMR_SERVICE_UNAVAILABLE", "No se pudo guardar el compás.")
        if r.status_code != 200:
            detail = "No se pudo actualizar el compás."
            with contextlib.suppress(ValueError):
                detail = str(r.json().get("detail") or detail)
            return ctx.fail(422, response, "MEASURE_UPDATE_FAILED", detail)
        summary = dict(job.get("summary") or {})
        summary["edited"] = True
        store.update_job(job_id, summary=summary)
        return ctx.ok(r.json())

    @router.get(
        "/api/v1/omr/jobs/{job_id}/visual-diff",
        tags=["OMR"],
        summary="Devuelve el Comparador Visual HTML (compás a compás) con corrector rápido integrado",
        response_model=None,
    )
    def omr_get_visual_diff(
        job_id: str,
        request: Request,
        response: Response,
        vt: str | None = Query(default=None),
        authorization: str | None = Header(default=None),
    ) -> Response | ErrorEnvelope:
        user_id, is_admin = _shared._current_identity(ctx, authorization)
        job = store.get_job(job_id)
        if job is None:
            return ctx.fail(404, response, "NOT_FOUND", "Conversión OMR no encontrada.")
        valid_vt = _verify_omr_view_token(job_id, vt)
        if not valid_vt and not is_admin and job["user_id"] and job["user_id"] != user_id:
            return ctx.fail(403, response, "FORBIDDEN", "No tienes acceso a esta conversión.")
        try:
            r = requests.get(f"{_OMR_SERVICE_URL}/v1/jobs/{job_id}/visual-diff", timeout=30)
        except requests.RequestException:
            return ctx.fail(502, response, "OMR_SERVICE_UNAVAILABLE", "No se pudo obtener el comparador visual.")
        if r.status_code != 200:
            return ctx.fail(404, response, "NOT_READY", "El comparador visual aún no está disponible.")

        # Inyectar contexto firmado para el corrector rápido inline y el salto a MuseEncore
        signed_vt = _sign_omr_view_token(job_id)
        raw_stem = Path(str(job["filename"])).stem or "partitura"
        stem = re.sub(r"[^a-zA-Z0-9._-]+", "_", raw_stem).strip("_") or "partitura"
        # Respetar X-Forwarded-Proto / X-Forwarded-Host (Apache proxy) para no emitir 127.0.0.1:8001
        fwd_proto = (request.headers.get("x-forwarded-proto") or request.url.scheme or "http").split(",")[0].strip()
        fwd_host = (request.headers.get("x-forwarded-host") or request.headers.get("host") or "").split(",")[0].strip()
        origin = f"{fwd_proto}://{fwd_host}" if fwd_host else str(request.base_url).rstrip("/")
        q_job = urllib.parse.quote(job_id)
        q_stem = urllib.parse.quote(stem)
        q_vt = urllib.parse.quote(signed_vt)
        mxl_url = f"{origin}/api/v1/omr/jobs/{q_job}/file/{q_stem}.musicxml?vt={q_vt}"
        ctx_payload = json.dumps(
            {
                "jobId": job_id,
                "viewToken": signed_vt,
                "apiBase": f"/api/v1/omr/jobs/{urllib.parse.quote(job_id)}",
                "museUrl": f"/muse/?url={urllib.parse.quote(mxl_url, safe='')}",
            },
            ensure_ascii=False,
        )
        html_text = r.text
        inject = f"<script>window.__OSAP_DIFF_CTX__ = {ctx_payload};</script>"
        if "<!-- OSAP_DIFF_CTX -->" in html_text:
            html_text = html_text.replace("<!-- OSAP_DIFF_CTX -->", inject, 1)
        else:
            html_text = html_text.replace("</body>", f"{inject}</body>", 1)
        return Response(content=html_text.encode("utf-8"), media_type="text/html; charset=utf-8")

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
                payload = r.json()
                return ctx.ok({"presets": payload.get("presets", []), "styles": payload.get("styles", [])})
        except requests.RequestException:
            pass
        return ctx.ok({"presets": [], "styles": []})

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
        style: Annotated[str, Form()] = "classic",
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
                data={
                    "preset": preset,
                    "transpose_semitones": str(transpose_semitones),
                    "style": style,
                },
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

    # --- Taller creativo de arreglos corales (2 a 6 voces + galería de propuestas) ---

    @router.get(
        "/api/v1/omr/arrange/creative/options",
        tags=["OMR"],
        summary="Lista plantillas de voces (2–6 voces), niveles de movimiento y variantes creativas",
        response_model=None,
    )
    def omr_creative_options() -> SuccessEnvelope[object]:
        try:
            r = requests.get(f"{_OMR_SERVICE_URL}/v1/arrange/creative/options", timeout=5)
            if r.status_code == 200:
                return ctx.ok(r.json())
        except requests.RequestException:
            pass
        return ctx.ok({"templates": [], "movement_levels": [], "variants": []})

    @router.post(
        "/api/v1/omr/arrange/creative/diagnose",
        tags=["OMR"],
        summary="Diagnostica una partitura (.mxl o job OMR): partes, tesituras, tonalidad, compás y secciones",
        response_model=None,
    )
    async def omr_creative_diagnose(
        response: Response,
        job_id: Annotated[str | None, Form()] = None,
        view_token: Annotated[str | None, Form()] = None,
        file: Annotated[UploadFile | None, File()] = None,
        authorization: str | None = Header(default=None),
    ) -> SuccessEnvelope[object] | ErrorEnvelope:
        user_id, is_admin = _shared._current_identity(ctx, authorization)
        src_filename = "partitura.musicxml"
        if file is not None:
            xml_bytes = await file.read()
            src_filename = Path(file.filename or src_filename).name
        elif job_id:
            job = store.get_job(job_id)
            if job is None:
                return ctx.fail(404, response, "NOT_FOUND", "Conversión OMR no encontrada.")
            valid_vt = _verify_omr_view_token(job_id, view_token)
            if not valid_vt and not is_admin and job["user_id"] and job["user_id"] != user_id:
                return ctx.fail(403, response, "FORBIDDEN", "No tienes acceso a esta conversión.")
            src_filename = f"{Path(str(job['filename'])).stem}.musicxml"
            try:
                up_xml = requests.get(f"{_OMR_SERVICE_URL}/v1/jobs/{job_id}/musicxml", timeout=20)
            except requests.RequestException:
                return ctx.fail(503, response, "OMR_SERVICE_UNAVAILABLE", "Servicio OMR no disponible.")
            if up_xml.status_code != 200:
                return ctx.fail(409, response, "NOT_READY", "El MusicXML del job aún no está disponible.")
            xml_bytes = up_xml.content
        else:
            return ctx.fail(422, response, "PAYLOAD_REQUIRED", "Envía un MusicXML/MXL o un job_id.")

        try:
            up = requests.post(
                f"{_OMR_SERVICE_URL}/v1/arrange/creative/diagnose",
                files={"file": (src_filename, xml_bytes, "application/octet-stream")},
                timeout=30,
            )
        except requests.RequestException:
            return ctx.fail(503, response, "OMR_SERVICE_UNAVAILABLE", "Servicio de diagnóstico no disponible.")
        if up.status_code != 200:
            detail = "No se pudo diagnosticar la partitura."
            with contextlib.suppress(Exception):
                detail = str(up.json().get("detail") or detail)
            return ctx.fail(422, response, "DIAGNOSE_FAILED", detail)
        return ctx.ok(up.json())

    @router.post(
        "/api/v1/omr/arrange/creative/proposals",
        tags=["OMR"],
        summary="Genera 3–5 propuestas corales creativas listas para preescucha y MuseEncore",
        response_model=None,
    )
    async def omr_creative_proposals(
        response: Response,
        template_id: Annotated[str, Form()] = "4v_satb",
        movement_level: Annotated[str, Form()] = "dinamico",
        transpose_semitones: Annotated[int, Form()] = 0,
        variants: Annotated[str, Form()] = (
            "bloque_limpio,antifonal,rotatoria_colchon,contramelodia_imitacion,ostinato_ritmico"
        ),
        job_id: Annotated[str | None, Form()] = None,
        view_token: Annotated[str | None, Form()] = None,
        file: Annotated[UploadFile | None, File()] = None,
        authorization: str | None = Header(default=None),
    ) -> SuccessEnvelope[object] | ErrorEnvelope:
        import base64

        user_id, is_admin = _shared._current_identity(ctx, authorization)
        src_filename = "partitura.musicxml"
        if file is not None:
            xml_bytes = await file.read()
            src_filename = Path(file.filename or src_filename).name
        elif job_id:
            job = store.get_job(job_id)
            if job is None:
                return ctx.fail(404, response, "NOT_FOUND", "Conversión OMR no encontrada.")
            valid_vt = _verify_omr_view_token(job_id, view_token)
            if not valid_vt and not is_admin and job["user_id"] and job["user_id"] != user_id:
                return ctx.fail(403, response, "FORBIDDEN", "No tienes acceso a esta conversión.")
            src_filename = f"{Path(str(job['filename'])).stem}.musicxml"
            try:
                up_xml = requests.get(f"{_OMR_SERVICE_URL}/v1/jobs/{job_id}/musicxml", timeout=20)
            except requests.RequestException:
                return ctx.fail(503, response, "OMR_SERVICE_UNAVAILABLE", "Servicio OMR no disponible.")
            if up_xml.status_code != 200:
                return ctx.fail(409, response, "NOT_READY", "El MusicXML del job aún no está disponible.")
            xml_bytes = up_xml.content
        else:
            return ctx.fail(422, response, "PAYLOAD_REQUIRED", "Envía un MusicXML/MXL o un job_id.")

        try:
            up = requests.post(
                f"{_OMR_SERVICE_URL}/v1/arrange/creative/proposals",
                files={"file": (src_filename, xml_bytes, "application/octet-stream")},
                data={
                    "template_id": template_id,
                    "movement_level": movement_level,
                    "transpose_semitones": str(transpose_semitones),
                    "variants": variants,
                },
                timeout=120,
            )
        except requests.RequestException:
            return ctx.fail(503, response, "OMR_SERVICE_UNAVAILABLE", "Servicio de arreglos creativos no disponible.")
        if up.status_code != 200:
            detail = "No se pudieron generar las propuestas."
            with contextlib.suppress(Exception):
                detail = str(up.json().get("detail") or detail)
            return ctx.fail(422, response, "ARRANGE_FAILED", detail)

        payload = up.json()
        stem = Path(src_filename).stem or "partitura"
        trans_tag = f"_{transpose_semitones:+d}st" if transpose_semitones != 0 else ""

        enriched_proposals: list[dict[str, Any]] = []
        for prop in payload.get("proposals", []):
            raw_b64 = prop.pop("musicxml_b64", "")
            if not raw_b64:
                continue
            prop_xml = base64.b64decode(raw_b64)
            out_name = f"{stem}_{template_id}_{prop['variant_id']}{trans_tag}.musicxml"
            prop["filename"] = out_name
            # Importar en osap-omr + persistir en OmrJobsStore para preescucha, MuseEncore y descarga
            try:
                imp = requests.post(
                    f"{_OMR_SERVICE_URL}/v1/jobs/import-musicxml",
                    files={"file": (out_name, prop_xml, "application/xml")},
                    timeout=30,
                )
                if imp.status_code == 200:
                    imp_data = imp.json()
                    child_job_id = str(imp_data["job_id"])
                    child_summary = dict(imp_data.get("summary") or {})
                    child_summary.update({
                        "project_parent_job_id": job_id,
                        "arrangement_variant": prop["variant_id"],
                        "arrangement_label": prop["label"],
                        "arrangement_template": template_id,
                        "arrangement_status": "borrador",
                        "ergonomics": prop.get("ergonomics"),
                        "section_plan": prop.get("section_plan"),
                    })
                    store.create_job(
                        job_id=child_job_id,
                        user_id=user_id,
                        source_kind="creative_arrange",
                        filename=out_name,
                        pages_spec=None,
                        work_id=None,
                        representation_id=None,
                        publish_pdf_allowed=False,
                        estimated_seconds=1,
                    )
                    store.update_job(
                        child_job_id,
                        status="ready",
                        pages_total=1,
                        pages_done=1,
                        summary=child_summary,
                    )
                    prop["job_id"] = child_job_id
                    prop["view_token"] = _sign_omr_view_token(child_job_id)
            except requests.RequestException:
                pass
            enriched_proposals.append(prop)

        payload["proposals"] = enriched_proposals
        return ctx.ok(payload)

    @router.post(
        "/api/v1/omr/arrange/creative/bundle",
        tags=["OMR"],
        summary="Descarga un paquete .zip con las propuestas elegidas y una guía de ensayo",
        response_model=None,
    )
    async def omr_creative_bundle(
        request: Request,
        response: Response,
        authorization: str | None = Header(default=None),
    ) -> Response | ErrorEnvelope:
        import io
        import zipfile

        user_id, is_admin = _shared._current_identity(ctx, authorization)
        try:
            body = await request.json()
        except Exception:
            body = {}
        job_ids = body.get("job_ids") if isinstance(body, dict) else None
        raw_vt = body.get("view_tokens") if isinstance(body, dict) else None
        view_tokens = raw_vt if isinstance(raw_vt, dict) else {}
        if not isinstance(job_ids, list) or not job_ids:
            return ctx.fail(422, response, "PAYLOAD_REQUIRED", "Indica al menos una propuesta (job_ids).")

        buf = io.BytesIO()
        readme_lines = [
            "OpenMusicRepository (OSAP) — Paquete de propuestas de arreglo coral",
            "====================================================================",
            "",
        ]
        added = 0
        with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_DEFLATED) as zf:
            for raw_jid in job_ids[:10]:
                jid = str(raw_jid).strip()
                if not jid:
                    continue
                job = store.get_job(jid)
                if job is None:
                    continue
                valid_vt = _verify_omr_view_token(jid, view_tokens.get(jid))
                if not valid_vt and not is_admin and job["user_id"] and job["user_id"] != user_id:
                    continue
                try:
                    up_xml = requests.get(f"{_OMR_SERVICE_URL}/v1/jobs/{jid}/musicxml", timeout=20)
                except requests.RequestException:
                    continue
                if up_xml.status_code != 200:
                    continue
                fname = Path(str(job.get("filename") or f"{jid}.musicxml")).name
                zf.writestr(fname, up_xml.content)
                added += 1
                summary = job.get("summary") or {}
                readme_lines.append(f"- {fname}")
                if summary.get("arrangement_label"):
                    readme_lines.append(f"  Propuesta: {summary['arrangement_label']}")
                ergo = summary.get("ergonomics") or {}
                if ergo:
                    rev = ergo.get("review_measures") or []
                    readme_lines.append(
                        f"  Ergonomía: {ergo.get('ergonomics_score', '-')}/100 "
                        f"({ergo.get('comfort_pct', '-')}% cómodo)"
                        + (f" · Compases revisables: {', '.join(str(x) for x in rev)}" if rev else "")
                    )
                for sec in summary.get("section_plan") or []:
                    readme_lines.append(
                        f"    · {sec.get('section')} (cc. {sec.get('measures')}): "
                        f"{sec.get('texture')} [líder: {sec.get('leader')}]"
                    )
                readme_lines.append("")
            zf.writestr("LEEME_ARREGLOS.txt", "\n".join(readme_lines).encode("utf-8"))

        if added == 0:
            return ctx.fail(404, response, "NOT_FOUND", "No se encontraron propuestas descargables.")

        return Response(
            content=buf.getvalue(),
            media_type="application/zip",
            headers={"Content-Disposition": "attachment; filename=\"propuestas_arreglos_osap.zip\""},
        )


    @router.post(
        "/api/v1/omr/jobs/{job_id}/contribute",
        tags=["OMR"],
        summary="Envía el resultado de una conversión OMR al circuito único de aportaciones",
        description=(
            "Crea un único expediente en `contributions` (idempotente por `omr:{job_id}`), "
            "adjunta el MusicXML (o versión corregida) y opcionalmente el PDF original si el "
            "usuario declara autorización, y lo envía a revisión administrativa. Nunca publica "
            "directamente en el catálogo."
        ),
        response_model=None,
    )
    async def omr_contribute_job(
        job_id: str,
        response: Response,
        rights_declaration: Annotated[str, Form()],
        resource_kind: Annotated[str, Form()] = "transcription",
        target_work_id: Annotated[str | None, Form()] = None,
        title: Annotated[str | None, Form()] = None,
        composer_name: Annotated[str | None, Form()] = None,
        composer_id: Annotated[str | None, Form()] = None,
        license_code: Annotated[str | None, Form(alias="license")] = None,
        declared_source: Annotated[str | None, Form()] = None,
        include_pdf: Annotated[bool, Form()] = False,
        pdf_rights_confirmed: Annotated[bool, Form()] = False,
        edited_musicxml: Annotated[UploadFile | None, File()] = None,
        authorization: str | None = Header(default=None),
    ) -> SuccessEnvelope[object] | ErrorEnvelope:
        from src.osap.application.contributions import ContributionError
        from src.osap.domain.votes import UnauthenticatedError

        user_id, is_admin = _shared._current_identity(ctx, authorization)
        if not user_id:
            return ctx.fail(
                401, response, "UNAUTHORIZED", "Inicia sesión para aportar partituras a OpenMusicRepository."
            )
        job = store.get_job(job_id)
        if job is None:
            return ctx.fail(404, response, "NOT_FOUND", "Conversión OMR no encontrada.")
        if not is_admin and job["user_id"] and job["user_id"] != user_id:
            return ctx.fail(403, response, "FORBIDDEN", "No tienes acceso a esta conversión.")
        if str(job.get("status") or "") not in ("ready", "done"):
            return ctx.fail(
                409, response, "NOT_READY", "La conversión debe haber finalizado (ready) antes de poder aportarla."
            )

        clean_work_id = (target_work_id or "").strip() or None
        clean_title = (title or "").strip() or None
        operation = "add_resource" if clean_work_id else "create_work"
        if operation == "create_work" and not clean_title:
            return ctx.fail(
                422, response, "PAYLOAD_REQUIRED", "Indica el título de la obra nueva o selecciona una obra existente."
            )

        if include_pdf and not pdf_rights_confirmed:
            return ctx.fail(
                422,
                response,
                "PDF_AUTHORIZATION_REQUIRED",
                "Debes confirmar expresamente que tienes autorización para distribuir el PDF original.",
            )

        stem = Path(str(job["filename"])).stem or "partitura"
        edited_validation: str | None = None
        edited_music_summary: dict[str, int] | None = None
        if edited_musicxml is not None:
            xml_bytes = await edited_musicxml.read()
            xml_name = edited_musicxml.filename or f"{stem}.musicxml"
            xml_mime = edited_musicxml.content_type or "application/vnd.recordare.musicxml+xml"
            ok_xml, xml_msg, xml_summary = _validate_musicxml_payload(xml_bytes, xml_name)
            if not ok_xml:
                return ctx.fail(422, response, "INVALID_MUSICXML", xml_msg)
            edited_validation = xml_msg
            edited_music_summary = xml_summary
        else:
            try:
                r_xml = requests.get(f"{_OMR_SERVICE_URL}/v1/jobs/{job_id}/musicxml", timeout=30)
            except requests.RequestException:
                return ctx.fail(502, response, "OMR_SERVICE_UNAVAILABLE", "No se pudo obtener el MusicXML del job.")
            if r_xml.status_code != 200 or not r_xml.content:
                return ctx.fail(404, response, "NOT_READY", "El MusicXML de esta conversión no está disponible.")
            xml_bytes = r_xml.content
            xml_name = f"{stem}.musicxml"
            xml_mime = "application/vnd.recordare.musicxml+xml"

        pdf_bytes: bytes | None = None
        if include_pdf:
            try:
                r_pdf = requests.get(f"{_OMR_SERVICE_URL}/v1/jobs/{job_id}/pdf", timeout=30)
            except requests.RequestException:
                return ctx.fail(
                    502,
                    response,
                    "OMR_SERVICE_UNAVAILABLE",
                    "No se pudo recuperar el PDF original desde el motor OMR.",
                )
            if r_pdf.status_code != 200 or not r_pdf.content:
                return ctx.fail(
                    409,
                    response,
                    "PDF_NOT_AVAILABLE",
                    "El PDF original ya no está disponible en el motor OMR; "
                    "desmarca «Adjuntar PDF» si quieres enviar solo el MusicXML.",
                )
            pdf_bytes = r_pdf.content

        relations: list[dict[str, Any]] = [
            {"relation_kind": "contribution", "relation_code": "aportante"}
        ]
        if (composer_id or "").strip() or (composer_name or "").strip():
            relations.append(
                {
                    "relation_kind": "musical",
                    "relation_code": "composer",
                    "person_id": (composer_id or "").strip() or None,
                    "person_name": (composer_name or "").strip() or None,
                }
            )

        payload: dict[str, Any] = {
            "origin": "omr",
            "type": resource_kind.strip() or "transcription",
            "resource_kind": resource_kind.strip() or "transcription",
            "rights_declaration": rights_declaration.strip(),
            "license": (license_code or "").strip() or None,
            "omr_job_id": job_id,
            "omr_summary": job.get("summary"),
            "edited_by_user": edited_musicxml is not None,
            "edited_validation": edited_validation,
            "edited_music_summary": edited_music_summary,
            "include_pdf": bool(include_pdf and pdf_bytes is not None),
            "pdf_rights_confirmed": bool(include_pdf and pdf_rights_confirmed),
        }
        if operation == "create_work":
            payload["title"] = clean_title

        clean_source = (declared_source or "").strip() or f"omr:{job_id}"
        try:
            created = ctx.api.create_contribution(
                authorization,
                operation,
                "work",
                clean_work_id,
                clean_source,
                relations,
                payload,
                f"omr:{job_id}",
            )
            if created.status in ("draft", "changes_requested"):
                # En reenvío tras changes_requested, sustituir el conjunto activo de ficheros
                # y actualizar derechos/payload (los anteriores quedan en contribution_events).
                if created.status == "changes_requested":
                    ctx.api.prepare_contribution_revision(
                        authorization,
                        created.id,
                        payload=payload,
                        declared_source=clean_source,
                        relations=relations,
                    )
                ctx.api.upload_contribution(
                    authorization, created.id, xml_name, xml_mime, xml_bytes
                )
                if pdf_bytes is not None:
                    ctx.api.upload_contribution(
                        authorization,
                        created.id,
                        str(job["filename"]),
                        "application/pdf",
                        pdf_bytes,
                    )
                submitted = ctx.api.submit_contribution(authorization, created.id)
                return ctx.ok(submitted)
            return ctx.ok(created)
        except UnauthenticatedError:
            return ctx.fail(401, response, "UNAUTHORIZED", "Login required")
        except ContributionError as exc:
            return ctx.fail(exc.status, response, exc.code, exc.message)

    return router
