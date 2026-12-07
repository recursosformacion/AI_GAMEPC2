"""Router de composers (F5.5)."""

from __future__ import annotations

from typing import TYPE_CHECKING

from fastapi import APIRouter, Header, Query, Response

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
from src.osap.domain.votes import ForbiddenError, UnauthenticatedError
from src.osap.infrastructure.storage.storage_composer_client import StorageComposerError

if TYPE_CHECKING:
    from src.osap.api.http.context import HttpContext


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
        authorization: str | None = Header(default=None),
    ) -> SuccessEnvelope[object] | ErrorEnvelope:
        from src.osap.api.http.filter_cache import FILTER_CACHE, filter_cache_key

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
            if not review
            else None
        )
        if cache_key is not None:
            hit, cached_dto = FILTER_CACHE.get(cache_key)
            if hit:
                response.headers["X-Filter-Cache"] = "HIT"
                return ctx.ok(cached_dto)
        try:
            # `review` es mantenimiento: exige admin. Sin `review` el catálogo es público
            # (osap-storage filtra no visibles y pagina sobre el resultado).
            if review:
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
                    epoch=epoch,
                    genre=genre,
                    instrument=instrument,
                ),
                review,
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
    def get_composer(person_id: str, response: Response) -> SuccessEnvelope[object] | ErrorEnvelope:
        try:
            detail = ctx.api.get_composer(person_id)
        except StorageComposerError:
            return ctx.fail(503, response, "SERVICE_UNAVAILABLE", "Composer service is not configured")
        # La consulta pública solo expone compositores visibles del Maestro.
        if detail is None or not bool(detail.get("visible", True)):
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
    def get_composer_biography(person_id: str, response: Response) -> SuccessEnvelope[object] | ErrorEnvelope:
        try:
            detail = ctx.api.get_composer_biography(person_id)
        except StorageComposerError:
            return ctx.fail(503, response, "SERVICE_UNAVAILABLE", "Composer service is not configured")
        if detail is None or not bool(detail.get("visible", True)):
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
    ) -> SuccessEnvelope[object] | ErrorEnvelope:
        try:
            detail = ctx.api.get_composer(person_id)
            if detail is None or not bool(detail.get("visible", True)):
                return ctx.fail(404, response, "NOT_FOUND", "Composer not found")
            return ctx.ok(_shared._composer_works_dto(ctx.api.composer_works(person_id, limit, offset)))
        except StorageComposerError:
            return ctx.fail(503, response, "SERVICE_UNAVAILABLE", "Composer service is not configured")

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
