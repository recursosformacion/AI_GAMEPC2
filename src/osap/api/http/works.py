"""Router de works (F5.5)."""

from __future__ import annotations

import re
import threading
from typing import TYPE_CHECKING, cast

from fastapi import APIRouter, Query, Response

from src.osap.api.contracts import (
    ErrorEnvelope,
    ResolutionSessionCreated,
    ResolutionSessionCreateRequest,
    SuccessEnvelope,
)
from src.osap.api.seo.slug import work_slug
from src.osap.infrastructure.persistence.storage_vote_store import StorageUnavailableError

if TYPE_CHECKING:
    from src.osap.api.http.context import HttpContext

_FILE_ID_RE = re.compile(r"(\d+)/?$")


def _merge_index_resources(ctx: HttpContext, doc: dict[str, object]) -> None:
    """Añade a `doc['resources']` las reps del ÍNDICE del mismo título.

    Storage guarda un recurso por obra; el índice puede tener varias representaciones de la
    misma pieza (varios ficheros). Así el detalle muestra todas (no solo la de storage).
    Los recursos se expresan con `file_id` numérico, que el backend resuelve al descargar.
    """
    resources = doc.get("resources")
    work = doc.get("work")
    if not isinstance(resources, list) or not isinstance(work, dict):
        return
    title = str(work.get("title") or "")
    composer = str(work.get("composer") or "") or None
    if not title:
        return
    existing = {
        r.get("file_id") for r in resources if isinstance(r, dict) and r.get("file_id") is not None
    }
    try:
        extra = ctx.api.index_representations_for(title, composer)
    except Exception:  # noqa: BLE001 — el detalle nunca debe fallar por el índice
        return
    from src.osap.api.http import shared as _shared
    base = ctx.container.storage_web_base()
    for rep in extra:
        match = _FILE_ID_RE.search(str(rep.get("download_url") or ""))
        if match is None:
            continue
        file_id = int(match.group(1))
        if file_id in existing:
            continue
        existing.add(file_id)
        resources.append(
            {
                "relative_path": None,
                "format": str(rep.get("format") or "MusicXML"),
                "file_id": file_id,
                "available": True,
                "url": _shared._storage_public_url(str(rep.get("download_url") or ""), base),
                "title": str(rep.get("title") or "") or None,
                "composer": str(rep.get("composer") or "") or None,
                "instrumentation": str(rep.get("instrumentation") or "") or None,
                "provider": str(rep.get("provider") or "") or None,
                "license": rep.get("license"),
            }
        )


def build_works_router(ctx: HttpContext) -> APIRouter:
    from src.osap.api.http import shared as _shared

    router: APIRouter = APIRouter()

    @router.get(
        "/api/v1/works/search",
        tags=["Works"],
        summary="Buscar obras por título/compositor y filtros",
        description="Búsqueda paginada sobre el catálogo de storage. Acepta comodines "
        "`*`/`?` en `q` y filtros de época, género e instrumento sobre la misma obra.",
        response_model=SuccessEnvelope[object] | ErrorEnvelope,
        responses=_shared._standard_errors(),
    )
    def search_works_catalog(
        response: Response,
        q: str = Query(default=""),
        composer: str = Query(default=""),
        epoch: int | None = Query(default=None, ge=1),
        genre: int | None = Query(default=None, ge=1),
        instrument: int | None = Query(default=None, ge=1),
        editable: bool = Query(default=False),
        limit: int = Query(default=30, ge=1, le=100),
        offset: int = Query(default=0, ge=0),
    ) -> SuccessEnvelope[object] | ErrorEnvelope:
        from src.osap.api.http.filter_cache import FILTER_CACHE, filter_cache_key

        cache_key = filter_cache_key(
            "works_search",
            q=f"{q}\x00{composer}\x00{int(editable)}" if (composer or editable) else q,
            epoch=epoch,
            genre=genre,
            instrument=instrument,
            limit=limit,
            offset=offset,
        )
        hit, cached_payload = FILTER_CACHE.get(cache_key)
        if hit:
            response.headers["X-Filter-Cache"] = "HIT"
            return ctx.ok(cached_payload)
        try:
            total: int = 0
            items: list[object]
            if epoch is None and instrument is None:
                # El índice incluye IMSLP/CPDL y todas las obras con ficha pública.
                result = ctx.api.search_works_index_catalog(
                    q,
                    genre=genre,
                    composer=composer or None,
                    editable_only=editable,
                    limit=limit,
                    offset=offset,
                )
                candidate = result.get("items")
                items = candidate if isinstance(candidate, list) else []
                raw_total = result.get("total")
                total = int(raw_total) if isinstance(raw_total, (int, str)) else 0
            else:
                items = list(
                    ctx.api.search_works_catalog(
                        q,
                        limit,
                        offset,
                        epoch=epoch,
                        genre=genre,
                        instrument=instrument,
                    )
                )
                total = len(items)
        except Exception:  # noqa: BLE001 — storage/índice no disponible
            return ctx.fail(503, response, "SERVICE_UNAVAILABLE", "Works service is not configured")
        resource_ids: list[int] = []
        for item in items:
            if not isinstance(item, dict):
                continue
            for value in item.get("resource_ids") or []:
                if isinstance(value, int):
                    resource_ids.append(value)
                elif isinstance(value, str) and value.isdigit():
                    resource_ids.append(int(value))
        index_ids = ctx.api.index_public_ids_for_storage_resources(resource_ids)
        out: list[dict[str, object]] = []
        for item in items:
            if not isinstance(item, dict):
                continue
            match = next(
                (
                    index_ids[value]
                    for value in item.get("resource_ids") or []
                    if isinstance(value, int) and value in index_ids
                ),
                None,
            )
            public_id = item.get("public_id") or (match["public_id"] if match else None)
            title = str(match["title"] if match else item.get("title") or "")
            out.append(
                {
                    **item,
                    "public_id": public_id,
                    "slug": work_slug(title) if public_id else None,
                    "representations": item.get("representations")
                    if item.get("representations") is not None
                    else (match["representations"] if match else None),
                    "providers": item.get("providers")
                    if item.get("providers") is not None
                    else (match["providers"] if match else None),
                }
            )
        payload = {"items": out, "total": total}
        FILTER_CACHE.set(cache_key, payload)
        response.headers["X-Filter-Cache"] = "MISS"
        return ctx.ok(payload)

    @router.get(
        "/api/v1/works/recent",
        tags=["Works"],
        summary="Recently added/updated works",
        description="Obras incorporadas o actualizadas más recientemente en el índice local "
        "(alimenta la portada). `limit` acotado a 24.",
        response_model=SuccessEnvelope[object] | ErrorEnvelope,
        responses={
            200: _shared._resp("Recent works", _shared._example({"items": []})),
            **_shared._standard_errors(),
        },
    )
    def recent_works(response: Response, limit: int = 8) -> SuccessEnvelope[object] | ErrorEnvelope:
        return ctx.ok({"items": ctx.api.recent_works(max(1, min(limit, 24)))})

    @router.get(
        "/api/v1/works/popular",
        tags=["Works"],
        summary="Most consulted works",
        description="Obras más consultadas en los últimos `days` días (por defecto 30). "
        "Mientras no haya consultas registradas se completa con las más descargadas. "
        "`limit` acotado a 10.",
        response_model=SuccessEnvelope[object] | ErrorEnvelope,
        responses={
            200: _shared._resp("Popular works", _shared._example({"basis": "consults", "items": []})),
            **_shared._standard_errors(),
        },
    )
    def popular_works(
        response: Response, limit: int = 5, days: int = 30
    ) -> SuccessEnvelope[object] | ErrorEnvelope:
        return ctx.ok(ctx.api.popular_works(max(1, min(limit, 10)), max(1, min(days, 365))))

    @router.get(
        "/api/v1/works/public/{work_id}",
        tags=["Works"],
        summary="Public work sheet (index)",
        description="Ficha pública de una obra del índice (la misma fuente que la página SEO), "
        "con sus representaciones. Acepta `index-<n>` o `<n>`. Sirve a la app para obras que "
        "aún no están en el store de compositores.",
        response_model=SuccessEnvelope[object] | ErrorEnvelope,
        responses={
            200: _shared._resp("Public work", _shared._example({})),
            404: _shared._NOT_FOUND_404,
            **_shared._standard_errors(),
        },
    )
    def public_work(response: Response, work_id: str) -> SuccessEnvelope[object] | ErrorEnvelope:
        target = ctx.api.seo_alias_target(work_id)
        data = ctx.api.seo_work(target or work_id)
        if data is None:
            return ctx.fail(404, response, "NOT_FOUND", "Work not found")
        return ctx.ok(
            {
                "work": {
                    "work_id": data.get("work_id"),
                    "title": data.get("title"),
                    "composer": data.get("composer"),
                    "catalogue": data.get("catalogue"),
                    "year": data.get("year"),
                    "instrumentation": data.get("instrumentation"),
                    "updated_at": data.get("updated_at"),
                    "source_count": data.get("source_count"),
                    "stats": data.get("stats")
                    or {"consults": 0, "downloads": 0, "download_bytes": 0, "last_day": None},
                },
                "representations": [
                    {
                        **rep,
                        "url": _shared._storage_public_url(
                            str(rep.get("url") or ""), ctx.container.storage_web_base()
                        ),
                    }
                    for rep in cast(
                        "list[dict[str, object]]", data.get("representations") or []
                    )
                    if isinstance(rep, dict)
                ],
            }
        )

    @router.get(
        "/api/v1/works/public/{work_id}/details",
        tags=["Works"],
        summary="Public work details (on demand)",
        description="Datos ricos de la obra desde el contrato HTTP de osap-storage, buscados "
        "por título/compositor al abrir la ficha. Sin tabla de correspondencias ni JOIN; "
        "requiere coincidencia exacta normalizada.",
        response_model=SuccessEnvelope[object] | ErrorEnvelope,
        responses={
            200: _shared._resp("OSAP work details", _shared._example({})),
            404: _shared._NOT_FOUND_404,
            **_shared._standard_errors(),
        },
    )
    def public_work_osap(
        response: Response, work_id: str
    ) -> SuccessEnvelope[object] | ErrorEnvelope:
        data = ctx.api.osap_work_details(work_id)
        if data is None:
            return ctx.fail(404, response, "NOT_FOUND", "OSAP work not found")
        return ctx.ok(data)

    @router.get(
        "/api/v1/works/{work_id}",
        tags=["Composers"],
        summary="Work detail (inspection)",
        description="Detalle completo de una obra (work + resources) para inspección administrativa.",
        response_model=SuccessEnvelope[object] | ErrorEnvelope,
        responses={
            200: _shared._resp("Work detail", _shared._example({})),
            404: _shared._NOT_FOUND_404,
            503: _shared._SERVICE_UNAVAILABLE_503,
            **_shared._standard_errors(),
        },
    )
    def get_work(work_id: str, response: Response) -> SuccessEnvelope[object] | ErrorEnvelope:
        try:
            doc = ctx.api.get_work(work_id)
        except StorageUnavailableError:
            return ctx.fail(503, response, "SERVICE_UNAVAILABLE", "Works service is not configured")
        if doc is None:
            return ctx.fail(404, response, "NOT_FOUND", "Work not found")
        _merge_index_resources(ctx, doc)
        return ctx.ok(doc)

    @router.post(
        "/api/v1/works/resolve",
        status_code=202,
        tags=["Works"],
        summary="Create a resolution session (non-blocking)",
        description="Crea una ResolutionSession (ADR-0033) y devuelve session_id "
        "inmediatamente (202). La adquisición/resolución ocurre en el worker de "
        "domain/jobs en segundo plano. Se consulta el progreso con GET "
        "/sessions/{id} y los resultados con GET /sessions/{id}/results. No modifica "
        "storage y no es un catálogo.",
        response_model=SuccessEnvelope[object] | ErrorEnvelope,
        responses={
            202: _shared._resp("Session created", _shared._example(_shared._resolution_session_created_example())),
            **_shared._standard_errors(422),
        },
    )
    async def resolve_works(
        payload: ResolutionSessionCreateRequest,
        response: Response,
    ) -> SuccessEnvelope[object] | ErrorEnvelope:
        works = [w.model_dump() for w in payload.works] if payload.works else None
        created = ctx.api.create_resolution_session(
            query=payload.query,
            works=works,
            providers=list(payload.providers) if payload.providers else None,
            policy=payload.policy.model_dump() if payload.policy else None,
        )
        session_id = cast("str", created["session_id"])
        # Dispara el worker en segundo plano: la adquisición+validación NO bloquea la
        # petición HTTP. El progreso se consulta con GET /sessions/{id}.
        threading.Thread(
            target=ctx.api.resolve_session,
            args=(session_id,),
            name=f"resolve-{session_id[:8]}",
            daemon=True,
        ).start()
        return ctx.ok(
            ResolutionSessionCreated(
                session_id=session_id,
                status=cast("str", created["status"]),
                created_at=cast("str", created["created_at"]),
                expires_at=cast("str", created["expires_at"]),
            )
        )

    return router
