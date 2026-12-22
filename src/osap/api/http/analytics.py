"""Router de analítica de uso (admin).

Expone los agregados diarios de uso (búsquedas y descargas). Separado de `work_statistics`
(valoración por votos, en osap-storage). Diseño: `docs/osap/usage-analytics-design.md`.
"""

from __future__ import annotations

import json
import logging
from typing import TYPE_CHECKING, Any

from fastapi import APIRouter, Header, Query, Request, Response

from src.osap.api.contracts import (
    ActivityMeResponse,
    AnalyticsMeResponse,
    AnalyticsOverviewResponse,
    ErrorEnvelope,
    FunnelMetricsResponse,
    SuccessEnvelope,
)
from src.osap.domain.votes import ForbiddenError, UnauthenticatedError
from src.osap.infrastructure.state.analytics.memory import today
from src.osap.infrastructure.visit_stats_store import VisitStatsStore

if TYPE_CHECKING:
    from src.osap.api.http.context import HttpContext

_log = logging.getLogger("osap.api.visits")


def _extract_client_ip(request: Request) -> str:
    for header in ("cf-connecting-ip", "x-forwarded-for", "x-real-ip"):
        val = request.headers.get(header)
        if val:
            first = val.split(",", 1)[0].strip()
            if first:
                return first
    return request.client.host if request.client else ""


def build_analytics_router(ctx: HttpContext) -> APIRouter:
    from src.osap.api.http import shared as _shared

    router: APIRouter = APIRouter()
    visit_store = VisitStatsStore()

    @router.get(
        "/api/v1/admin/analytics/overview",
        tags=["Admin"],
        summary="Analytics overview (usage)",
        description="Agregados diarios de uso (búsquedas con/sin resultados y descargas) en "
        "el rango [from_day, to_day] (YYYY-MM-DD; por defecto, hoy). Exige role=admin.",
        response_model=SuccessEnvelope[AnalyticsOverviewResponse] | ErrorEnvelope,
        responses={
            200: _shared._resp("Analytics overview", _shared._example({})),
            401: _shared._UNAUTHORIZED_401,
            403: _shared._FORBIDDEN_403,
        },
    )
    def analytics_overview(
        response: Response,
        from_day: str | None = Query(default=None),
        to_day: str | None = Query(default=None),
        authorization: str | None = Header(default=None),
    ) -> SuccessEnvelope[object] | ErrorEnvelope:
        try:
            ctx.api.require_admin(authorization)
        except UnauthenticatedError:
            return ctx.fail(401, response, "UNAUTHORIZED", "Login required")
        except ForbiddenError:
            return ctx.fail(403, response, "FORBIDDEN", "Admin role required")
        default_day = today()
        start = from_day or default_day
        end = to_day or default_day
        if start > end:
            start, end = end, start
        data = ctx.api.analytics_overview(start, end)
        return ctx.ok(AnalyticsOverviewResponse(from_day=start, to_day=end, **data))

    @router.get(
        "/api/v1/analytics/me",
        tags=["Quota"],
        summary="My usage analytics",
        description="Estadísticas del propio usuario autenticado (descargas, cuota y etapa del "
        "funnel). La identidad se toma del token; no acepta parámetros de usuario.",
        response_model=SuccessEnvelope[AnalyticsMeResponse] | ErrorEnvelope,
        responses={
            200: _shared._resp("My analytics", _shared._example({})),
            401: _shared._UNAUTHORIZED_401,
        },
    )
    def analytics_me(
        response: Response,
        from_day: str | None = Query(default=None),
        to_day: str | None = Query(default=None),
        authorization: str | None = Header(default=None),
    ) -> SuccessEnvelope[object] | ErrorEnvelope:
        data = ctx.api.analytics_me(authorization, from_day, to_day)
        if data is None:
            return ctx.fail(401, response, "UNAUTHORIZED", "Login required")
        return ctx.ok(AnalyticsMeResponse.model_validate(data))

    @router.get(
        "/api/v1/activity/me",
        tags=["Quota"],
        summary="Mi Actividad (panel personal)",
        description="Panel de actividad del usuario autenticado: resumen (descargas/cuota), "
        "aportaciones, pendientes, mis descargas, impacto y actividad reciente. Identidad del token.",
        response_model=SuccessEnvelope[ActivityMeResponse] | ErrorEnvelope,
        responses={
            200: _shared._resp("Mi Actividad", _shared._example({})),
            401: _shared._UNAUTHORIZED_401,
        },
    )
    def activity_me(
        response: Response,
        from_day: str | None = Query(default=None),
        to_day: str | None = Query(default=None),
        authorization: str | None = Header(default=None),
    ) -> SuccessEnvelope[object] | ErrorEnvelope:
        data = ctx.api.activity_me(authorization, from_day, to_day)
        if data is None:
            return ctx.fail(401, response, "UNAUTHORIZED", "Login required")
        return ctx.ok(ActivityMeResponse.model_validate(data))

    @router.get(
        "/api/v1/admin/analytics/funnel",
        tags=["Admin"],
        summary="Funnel metrics (S0-S4)",
        description="Métricas del funnel de acceso/contribución (eventos y usuarios únicos) "
        "derivadas de `funnel_events` + `download_usage` en [from_day, to_day]. Exige role=admin.",
        response_model=SuccessEnvelope[FunnelMetricsResponse] | ErrorEnvelope,
        responses={
            200: _shared._resp("Funnel metrics", _shared._example({})),
            401: _shared._UNAUTHORIZED_401,
            403: _shared._FORBIDDEN_403,
        },
    )
    def admin_funnel_metrics(
        response: Response,
        from_day: str | None = Query(default=None),
        to_day: str | None = Query(default=None),
        authorization: str | None = Header(default=None),
    ) -> SuccessEnvelope[object] | ErrorEnvelope:
        try:
            ctx.api.require_admin(authorization)
        except UnauthenticatedError:
            return ctx.fail(401, response, "UNAUTHORIZED", "Login required")
        except ForbiddenError:
            return ctx.fail(403, response, "FORBIDDEN", "Admin role required")
        default_day = today()
        start = from_day or default_day
        end = to_day or default_day
        if start > end:
            start, end = end, start
        return ctx.ok(FunnelMetricsResponse.model_validate(ctx.api.funnel_metrics(start, end)))

    @router.post(
        "/api/v1/analytics/visit",
        tags=["System"],
        summary="Record cookieless page visit",
        description="Beacon ligero sin cookies ni PII para registrar visitas desde app, blog y chorus.",
    )
    async def record_visit(request: Request) -> dict[str, Any]:
        payload: dict[str, Any] = {}
        try:
            raw = await request.body()
            if raw:
                parsed = json.loads(raw.decode("utf-8", errors="ignore"))
                if isinstance(parsed, dict):
                    payload = parsed
        except Exception:
            payload = {}

        raw_path = str(payload.get("path") or "/")
        # Nunca registrar rutas de administración interna
        if raw_path.startswith("/admin"):
            return {"ok": True, "ignored": True}

        screen_w_raw = payload.get("screen_w")
        screen_w: int | None = None
        if isinstance(screen_w_raw, int):
            screen_w = screen_w_raw
        elif isinstance(screen_w_raw, str) and screen_w_raw.isdigit():
            screen_w = int(screen_w_raw)

        try:
            visit_store.record_visit(
                site=str(payload.get("site") or "app"),
                path=raw_path,
                referrer=str(payload.get("referrer") or ""),
                client_ip=_extract_client_ip(request),
                user_agent=request.headers.get("user-agent"),
                country=request.headers.get("cf-ipcountry"),
                lang=str(payload.get("lang") or ""),
                accept_language=request.headers.get("accept-language"),
                screen_w=screen_w,
            )
        except Exception:
            _log.exception("Failed to record visit")
        return {"ok": True}

    @router.get(
        "/api/v1/admin/analytics/visits",
        tags=["Admin"],
        summary="Local visit analytics summary",
        description="Resumen local de visitas (app, blog, chorus, web) sin cookies: "
        "totales, serie diaria, países, orígenes, páginas, dispositivos e idiomas. Exige role=admin.",
        responses={
            200: _shared._resp("Visit analytics summary", _shared._example({})),
            401: _shared._UNAUTHORIZED_401,
            403: _shared._FORBIDDEN_403,
        },
    )
    def admin_visit_analytics(
        response: Response,
        days: int = Query(default=30, ge=1, le=90),
        site: str | None = Query(default=None),
        include_bots: bool = Query(default=False),
        authorization: str | None = Header(default=None),
    ) -> SuccessEnvelope[object] | ErrorEnvelope:
        try:
            ctx.api.require_admin(authorization)
        except UnauthenticatedError:
            return ctx.fail(401, response, "UNAUTHORIZED", "Login required")
        except ForbiddenError:
            return ctx.fail(403, response, "FORBIDDEN", "Admin role required")
        data = visit_store.summary(days=days, site=site, include_bots=include_bots)
        return ctx.ok(data)

    return router
