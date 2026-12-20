"""Router de composers (F5.5)."""

from __future__ import annotations

from datetime import date, timedelta
from typing import TYPE_CHECKING, Any

import pymysql
from fastapi import APIRouter, Header, Query, Response
from pymysql.cursors import DictCursor

from src.osap.api.contracts import (
    CatalogueRead,
    ComposerDetailResponse,
    ComposerListResponse,
    ComposerResolveRequest,
    ComposerResolveResponse,
    ComposerWorksResponse,
    EnsembleRead,
    EpochRead,
    ErrorEnvelope,
    GenreRead,
    InstrumentCategoryRead,
    InstrumentRead,
    SuccessEnvelope,
)
from src.osap.api.seo.slug import slugify
from src.osap.domain.votes import ForbiddenError, UnauthenticatedError
from src.osap.infrastructure.storage.storage_composer_client import StorageComposerError

if TYPE_CHECKING:
    from src.osap.api.http.context import HttpContext


def _fetch_composer_stats(db_cfg: dict[str, Any], person_id: str) -> dict[str, object]:
    """Estadísticas públicas de alcance de un compositor (obras, descargas y consultas)."""
    empty: dict[str, object] = {
        "person_id": person_id,
        "works_count": 0,
        "representations_count": 0,
        "downloads_total": 0,
        "downloads_30d": 0,
        "consults_total": 0,
        "consults_30d": 0,
        "top_works": [],
    }
    host = str(db_cfg.get("host") or "")
    user = str(db_cfg.get("user") or "")
    database = str(db_cfg.get("database") or db_cfg.get("name") or "")
    if not host or not user or not database:
        return empty
    try:
        conn = pymysql.connect(
            host=host,
            port=int(db_cfg.get("port") or 3306),
            user=user,
            password=str(db_cfg.get("password") or ""),
            database=database,
            charset="utf8mb4",
            cursorclass=DictCursor,
            connect_timeout=2,
            read_timeout=3,
        )
    except Exception:
        return empty

    try:
        cutoff_30d = (date.today() - timedelta(days=30)).isoformat()
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT id, COALESCE(public_id, CONCAT('index-', id)) AS public_id, title
                FROM index_works
                WHERE person_id = %s
                """,
                (person_id,),
            )
            works_rows = list(cur.fetchall() or [])
            if not works_rows:
                return empty

            cur.execute(
                """
                SELECT COUNT(*) AS cnt
                FROM index_representations ir
                JOIN index_works iw ON iw.id = ir.work_id
                WHERE iw.person_id = %s
                """,
                (person_id,),
            )
            rep_row = cur.fetchone() or {}
            representations_count = int(rep_row.get("cnt") or 0)

            # Mapa de claves posibles (public_id y id numérico) → public_id canónico + título
            work_meta: dict[str, tuple[str, str]] = {}
            alias_to_pub: dict[str, str] = {}
            for w in works_rows:
                pub = str(w.get("public_id") or f"index-{w['id']}")
                title = str(w.get("title") or "")
                work_meta[pub] = (pub, title)
                alias_to_pub[pub] = pub
                alias_to_pub[str(w["id"])] = pub

            lookup_keys = list(alias_to_pub.keys())
            dl_by_pub: dict[str, int] = {}
            c_by_pub: dict[str, int] = {}
            downloads_total = 0
            downloads_30d = 0
            consults_total = 0
            consults_30d = 0

            chunk_size = 400
            for i in range(0, len(lookup_keys), chunk_size):
                chunk = lookup_keys[i : i + chunk_size]
                placeholders = ",".join(["%s"] * len(chunk))
                try:
                    cur.execute(
                        f"""
                        SELECT work_id,
                               SUM(quantity) AS dl_total,
                               SUM(CASE WHEN day >= %s THEN quantity ELSE 0 END) AS dl_30d
                        FROM analytics_downloads
                        WHERE work_id IN ({placeholders})
                        GROUP BY work_id
                        """,
                        (cutoff_30d, *chunk),
                    )
                    for row in cur.fetchall() or []:
                        pub = alias_to_pub.get(str(row.get("work_id") or ""))
                        if not pub:
                            continue
                        dtot = int(row.get("dl_total") or 0)
                        d30 = int(row.get("dl_30d") or 0)
                        downloads_total += dtot
                        downloads_30d += d30
                        dl_by_pub[pub] = dl_by_pub.get(pub, 0) + dtot
                except Exception:
                    pass

                try:
                    cur.execute(
                        f"""
                        SELECT work_id,
                               SUM(consults) AS c_total,
                               SUM(CASE WHEN day >= %s THEN consults ELSE 0 END) AS c_30d
                        FROM analytics_consults_daily
                        WHERE work_id IN ({placeholders})
                        GROUP BY work_id
                        """,
                        (cutoff_30d, *chunk),
                    )
                    for row in cur.fetchall() or []:
                        pub = alias_to_pub.get(str(row.get("work_id") or ""))
                        if not pub:
                            continue
                        ctot = int(row.get("c_total") or 0)
                        c30 = int(row.get("c_30d") or 0)
                        consults_total += ctot
                        consults_30d += c30
                        c_by_pub[pub] = c_by_pub.get(pub, 0) + ctot
                except Exception:
                    pass

        scored: list[tuple[int, str, str, int, int]] = []
        for pub, (_, title) in work_meta.items():
            dl = dl_by_pub.get(pub, 0)
            co = c_by_pub.get(pub, 0)
            if dl > 0 or co > 0:
                scored.append((dl * 3 + co, pub, title, dl, co))
        scored.sort(key=lambda x: (-x[0], x[2]))
        top_works = [
            {
                "public_id": pub,
                "title": title,
                "slug": slugify(title),
                "downloads": dl,
                "consults": co,
            }
            for _, pub, title, dl, co in scored[:5]
        ]

        return {
            "person_id": person_id,
            "works_count": len(works_rows),
            "representations_count": representations_count,
            "downloads_total": downloads_total,
            "downloads_30d": downloads_30d,
            "consults_total": consults_total,
            "consults_30d": consults_30d,
            "top_works": top_works,
        }
    except Exception:
        return empty
    finally:
        conn.close()


def build_composers_router(ctx: HttpContext) -> APIRouter:
    from src.osap.api.http import shared as _shared

    router: APIRouter = APIRouter()

    @router.get(
        "/api/v1/composers",
        tags=["Composers"],
        summary="List composers",
        description="Consulta pública de compositores (listado, q, paginado). Backend: osap-storage con storage:read.",
        response_model=SuccessEnvelope[ComposerListResponse] | ErrorEnvelope,
        responses={
            200: _shared._resp("Composers list", _shared._example({})),
            503: _shared._SERVICE_UNAVAILABLE_503,
            **_shared._standard_errors(),
        },
    )
    def list_composers(
        response: Response,
        q: str | None = Query(default=None),
        epoch: int | None = Query(default=None, ge=1),
        genre: int | None = Query(default=None, ge=1),
        instrument: int | None = Query(default=None, ge=1),
        limit: int = Query(50, ge=1, le=500),
        offset: int = Query(0, ge=0),
        review: str | None = Query(
            default=None,
            pattern=r"^(correct|incorrect|reviewed|not_reviewed|not_reviewed_[123])$",
            description="Filtro por estado de revisión (**solo mantenimiento/admin**; "
            "incluye niveles de dificultad).",
        ),
        visible: str | None = Query(
            default=None,
            pattern=r"^(visible|hidden|all)$",
            description="Filtro de visibilidad (`hidden`/`all` exigen admin).",
        ),
        authorization: str | None = Header(default=None),
    ) -> SuccessEnvelope[object] | ErrorEnvelope:
        from src.osap.api.http.filter_cache import FILTER_CACHE, filter_cache_key

        is_maintenance = bool(review) or (visible in {"hidden", "all"})
        cache_key = (
            filter_cache_key(
                "composers",
                q=q,
                epoch=epoch,
                genre=genre,
                instrument=instrument,
                limit=limit,
                offset=offset,
            )
            if not is_maintenance
            else None
        )
        if cache_key is not None:
            hit, cached_dto = FILTER_CACHE.get(cache_key)
            if hit:
                response.headers["X-Filter-Cache"] = "HIT"
                return ctx.ok(cached_dto)
        try:
            # `review` o `visible=hidden|all` es mantenimiento: exige admin.
            if is_maintenance:
                ctx.api._require_admin(authorization)
            data, public = _shared._list_public_or_maintenance(
                lambda page_limit, page_offset: ctx.api.list_composers(
                    q,
                    page_limit,
                    page_offset,
                    None,
                    public=True,
                    epoch=epoch,
                    genre=genre,
                    instrument=instrument,
                ),
                lambda page_limit, page_offset: ctx.api.list_composers(
                    q,
                    page_limit,
                    page_offset,
                    review,
                    visible=visible,
                    epoch=epoch,
                    genre=genre,
                    instrument=instrument,
                ),
                "maintenance" if is_maintenance else None,
                limit,
                offset,
            )
        except UnauthenticatedError:
            return ctx.fail(401, response, "UNAUTHORIZED", "Login required")
        except ForbiddenError:
            return ctx.fail(403, response, "FORBIDDEN", "Admin role required")
        except StorageComposerError:
            return ctx.fail(503, response, "SERVICE_UNAVAILABLE", "Composer service is not configured")
        # Recuento de obras desde el ÍNDICE local (el catálogo realmente consultable);
        # osap-storage puede tener 0 si la obra no está vinculada allí.
        items = data.get("items") if isinstance(data, dict) else None
        if isinstance(items, list):
            ids = [str(i.get("id")) for i in items if isinstance(i, dict) and i.get("id")]
            counts = ctx.api.index_works_counts(ids)
            for item in items:
                if isinstance(item, dict) and str(item.get("id") or "") in counts:
                    item["works_count"] = counts[str(item["id"])]
        dto = _shared._composer_list_dto(data, public=public)
        if cache_key is not None:
            FILTER_CACHE.set(cache_key, dto)
            response.headers["X-Filter-Cache"] = "MISS"
        return ctx.ok(dto)

    def _is_admin(authorization: str | None) -> bool:
        if not authorization:
            return False
        try:
            ctx.api._require_admin(authorization)
            return True
        except (UnauthenticatedError, ForbiddenError):
            return False

    @router.get(
        "/api/v1/composers/{person_id}",
        tags=["Composers"],
        summary="Composer detail",
        description="Detalle de un compositor. Backend: osap-storage con storage:read.",
        response_model=SuccessEnvelope[ComposerDetailResponse] | ErrorEnvelope,
        responses={
            200: _shared._resp("Composer detail", _shared._example({})),
            404: _shared._NOT_FOUND_404,
            **_shared._standard_errors(),
        },
    )
    def get_composer(
        person_id: str,
        response: Response,
        authorization: str | None = Header(default=None),
    ) -> SuccessEnvelope[object] | ErrorEnvelope:
        try:
            detail = ctx.api.get_composer(person_id)
        except StorageComposerError:
            return ctx.fail(503, response, "SERVICE_UNAVAILABLE", "Composer service is not configured")
        # La consulta pública solo expone compositores visibles; admin puede inspeccionar ocultos.
        if detail is None or (not bool(detail.get("visible", True)) and not _is_admin(authorization)):
            return ctx.fail(404, response, "NOT_FOUND", "Composer not found")
        counts = ctx.api.index_works_counts([str(detail.get("id") or "")])
        if str(detail.get("id") or "") in counts:
            detail["works_count"] = counts[str(detail["id"])]
        return ctx.ok(_shared._composer_detail_dto(detail))

    @router.get(
        "/api/v1/composers/{person_id}/biography",
        tags=["Composers"],
        summary="Composer biography",
        description="Detalle de un compositor con su biografía (resumen, época, nacionalidad, "
        "obras clave, dato clave, referencias) y las obras del compositor. "
        "Backend: osap-storage con storage:read.",
        response_model=SuccessEnvelope[ComposerDetailResponse] | ErrorEnvelope,
        responses={
            200: _shared._resp("Composer biography", _shared._example({})),
            404: _shared._NOT_FOUND_404,
            **_shared._standard_errors(),
        },
    )
    def get_composer_biography(
        person_id: str,
        response: Response,
        authorization: str | None = Header(default=None),
    ) -> SuccessEnvelope[object] | ErrorEnvelope:
        try:
            detail = ctx.api.get_composer_biography(person_id)
        except StorageComposerError:
            return ctx.fail(503, response, "SERVICE_UNAVAILABLE", "Composer service is not configured")
        if detail is None or (not bool(detail.get("visible", True)) and not _is_admin(authorization)):
            return ctx.fail(404, response, "NOT_FOUND", "Composer not found")
        counts = ctx.api.index_works_counts([str(detail.get("id") or "")])
        if str(detail.get("id") or "") in counts:
            detail["works_count"] = counts[str(detail["id"])]
        return ctx.ok(_shared._composer_detail_dto(detail))

    @router.get(
        "/api/v1/catalogues",
        tags=["Composers"],
        summary="List catalogues",
        description="Lista los catálogos (Köchel, BWV, …) desde osap-storage. Se puede filtrar "
        "por prefijo de sigla (?prefix=K) o por compositor (?composer=mozart).",
        response_model=SuccessEnvelope[list[CatalogueRead]] | ErrorEnvelope,
        responses={
            200: _shared._resp("Catalogues", _shared._example([])),
            503: _shared._resp("Storage unavailable", _shared._example({})),
        },
    )
    def list_catalogues(
        response: Response,
        prefix: str | None = Query(default=None),
        composer: str | None = Query(default=None),
    ) -> SuccessEnvelope[object] | ErrorEnvelope:
        try:
            return ctx.ok(ctx.api.catalogues(prefix, composer))
        except StorageComposerError:
            return ctx.fail(503, response, "SERVICE_UNAVAILABLE", "Storage service is not configured")

    @router.get(
        "/api/v1/composers/{person_id}/works",
        tags=["Composers"],
        summary="Composer works",
        description="Obras de un compositor. Backend: osap-storage con storage:read.",
        response_model=SuccessEnvelope[ComposerWorksResponse] | ErrorEnvelope,
        responses={
            200: _shared._resp("Composer works", _shared._example({})),
            503: _shared._SERVICE_UNAVAILABLE_503,
            **_shared._standard_errors(),
        },
    )
    def composer_works(
        response: Response,
        person_id: str,
        limit: int = Query(50, ge=1, le=500),
        offset: int = Query(0, ge=0),
        authorization: str | None = Header(default=None),
    ) -> SuccessEnvelope[object] | ErrorEnvelope:
        try:
            detail = ctx.api.get_composer(person_id)
            if detail is None or (not bool(detail.get("visible", True)) and not _is_admin(authorization)):
                return ctx.fail(404, response, "NOT_FOUND", "Composer not found")
            return ctx.ok(_shared._composer_works_dto(ctx.api.composer_works(person_id, limit, offset)))
        except StorageComposerError:
            return ctx.fail(503, response, "SERVICE_UNAVAILABLE", "Composer service is not configured")

    @router.get(
        "/api/v1/composers/{person_id}/stats",
        tags=["Composers"],
        summary="Composer public reach stats",
        description="Estadísticas públicas de alcance de un compositor: obras indexadas, "
        "representaciones, descargas (totales y últimos 30 días), consultas y top 5 obras.",
        response_model=SuccessEnvelope[object] | ErrorEnvelope,
        responses={
            200: _shared._resp("Composer reach stats", _shared._example({})),
            **_shared._standard_errors(),
        },
    )
    def composer_stats(person_id: str) -> SuccessEnvelope[object]:
        return ctx.ok(_fetch_composer_stats(ctx.container.op_store_config(), person_id))

    @router.get(
        "/api/v1/composers/{person_id}/index-works",
        tags=["Composers"],
        summary="Composer works in the public index",
        description="Obras ya indexadas de un compositor (ids `index-*`), con catálogo. Es la "
        "fuente de la lista pública y de los enlaces a la ficha HTML de obra.",
        response_model=SuccessEnvelope[object] | ErrorEnvelope,
        responses={
            200: _shared._resp("Index works", _shared._example({})),
            404: _shared._NOT_FOUND_404,
            **_shared._standard_errors(),
        },
    )
    def composer_index_works(
        response: Response,
        person_id: str,
        limit: int = Query(300, ge=1, le=500),
        offset: int = Query(0, ge=0),
    ) -> SuccessEnvelope[object] | ErrorEnvelope:
        detail = ctx.api.seo_person(person_id)
        if detail is None:
            return ctx.fail(404, response, "NOT_FOUND", "Composer not found")
        return ctx.ok(ctx.api.seo_person_works(person_id, limit, offset))

    @router.post(
        "/api/v1/composers/resolve",
        status_code=200,
        tags=["Composers"],
        summary="Resolve a composer identity (read-only)",
        description="Resuelve la identidad de un compositor a partir del contexto (nombre + obra "
        "opcional + fuente + representaciones). No modifica nada en storage: devuelve un veredicto "
        "`resolved | ambiguous | not_found` con confianza, evidencia y candidatos. Nunca inventa "
        "un compositor. No se envía ni devuelve `person_id`.",
        response_model=SuccessEnvelope[ComposerResolveResponse] | ErrorEnvelope,
        responses={
            200: _shared._resp(
                "Resolved composer identity",
                _shared._example(
                    {
                        "status": "resolved",
                        "composer": {"name": "Wolfgang Amadeus Mozart", "aliases": [], "external_ids": {}},
                        "confidence": 0.9,
                        "input_quality": "normal",
                        "candidates": [],
                        "evidence": [],
                    }
                ),
            ),
            **_shared._standard_errors(422),
        },
    )
    async def resolve_composer(
        payload: ComposerResolveRequest,
        response: Response,
    ) -> SuccessEnvelope[object] | ErrorEnvelope:
        source = payload.source
        reps = [{"title": r.title, "provider": r.provider, "format": r.format} for r in payload.representations]
        decision = await ctx.api.resolve_composer(
            composer=payload.composer.name if payload.composer else None,
            work_title=payload.work.title,
            work_catalog=payload.work.catalog,
            work_year=payload.work.year,
            source_provider=source.provider if source else None,
            source_work_id=source.source_work_id if source else None,
            representations=reps,
        )
        return ctx.ok(_shared._composer_resolve_dto(decision))

    @router.get(
        "/api/v1/epochs",
        tags=["Epochs"],
        summary="List epochs",
        description="Catálogo público de épocas históricas (id, título, años, descripción). "
        "Backend: osap-storage.",
        response_model=SuccessEnvelope[list[EpochRead]] | ErrorEnvelope,
        responses={
            200: _shared._resp("Epochs", _shared._example([])),
            503: _shared._SERVICE_UNAVAILABLE_503,
        },
    )
    def list_epochs(response: Response) -> SuccessEnvelope[object] | ErrorEnvelope:
        try:
            return ctx.ok(ctx.api.list_epochs())
        except StorageComposerError:
            return ctx.fail(503, response, "SERVICE_UNAVAILABLE", "Storage service is not configured")

    @router.get(
        "/api/v1/genres",
        tags=["Classifications"],
        summary="List genres",
        description="Catálogo público de géneros musicales (macro-familia). Backend: osap-storage.",
        response_model=SuccessEnvelope[list[GenreRead]] | ErrorEnvelope,
        responses={
            200: _shared._resp("Genres", _shared._example([])),
            503: _shared._SERVICE_UNAVAILABLE_503,
        },
    )
    def list_genres(response: Response) -> SuccessEnvelope[object] | ErrorEnvelope:
        try:
            return ctx.ok(ctx.api.list_genres())
        except StorageComposerError:
            return ctx.fail(503, response, "SERVICE_UNAVAILABLE", "Storage service is not configured")

    @router.get(
        "/api/v1/instrument-categories",
        tags=["Classifications"],
        summary="List instrument categories",
        description="Categorías y subfamilias de instrumentos. Backend: osap-storage.",
        response_model=SuccessEnvelope[list[InstrumentCategoryRead]] | ErrorEnvelope,
        responses={
            200: _shared._resp("Instrument categories", _shared._example([])),
            503: _shared._SERVICE_UNAVAILABLE_503,
        },
    )
    def list_instrument_categories(response: Response) -> SuccessEnvelope[object] | ErrorEnvelope:
        try:
            return ctx.ok(ctx.api.list_instrument_categories())
        except StorageComposerError:
            return ctx.fail(503, response, "SERVICE_UNAVAILABLE", "Storage service is not configured")

    @router.get(
        "/api/v1/instruments",
        tags=["Classifications"],
        summary="List instruments",
        description="Instrumentos y voces (nombre en/es, alias, códigos IMSLP). Backend: osap-storage.",
        response_model=SuccessEnvelope[list[InstrumentRead]] | ErrorEnvelope,
        responses={
            200: _shared._resp("Instruments", _shared._example([])),
            503: _shared._SERVICE_UNAVAILABLE_503,
        },
    )
    def list_instruments(response: Response) -> SuccessEnvelope[object] | ErrorEnvelope:
        try:
            return ctx.ok(ctx.api.list_instruments())
        except StorageComposerError:
            return ctx.fail(503, response, "SERVICE_UNAVAILABLE", "Storage service is not configured")

    @router.get(
        "/api/v1/ensembles",
        tags=["Classifications"],
        summary="List ensembles",
        description="Ensembles y formaciones con su descripción. Backend: osap-storage.",
        response_model=SuccessEnvelope[list[EnsembleRead]] | ErrorEnvelope,
        responses={
            200: _shared._resp("Ensembles", _shared._example([])),
            503: _shared._SERVICE_UNAVAILABLE_503,
        },
    )
    def list_ensembles(response: Response) -> SuccessEnvelope[object] | ErrorEnvelope:
        try:
            return ctx.ok(ctx.api.list_ensembles())
        except StorageComposerError:
            return ctx.fail(503, response, "SERVICE_UNAVAILABLE", "Storage service is not configured")

    return router
