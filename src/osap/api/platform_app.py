"""V3.1 — OSAP Platform API (FastAPI HTTP adapter): composición (F5.5).

Inicialización, container e `include_router`. La infraestructura compartida (DTOs,
ejemplos, tags y helpers) vive en `api/http/shared.py`.
"""

from __future__ import annotations

import logging
from typing import TYPE_CHECKING

from fastapi import FastAPI, Request

from src.osap.api.http.admin import build_admin_router
from src.osap.api.http.admin_ops import build_admin_ops_router
from src.osap.api.http.ads import build_ads_router
from src.osap.api.http.amigos import build_amigos_router
from src.osap.api.http.analytics import build_analytics_router
from src.osap.api.http.auth import build_auth_router
from src.osap.api.http.collaborators import build_collaborators_router
from src.osap.api.http.composers import build_composers_router
from src.osap.api.http.context import HttpContext
from src.osap.api.http.contributions import build_contributions_router
from src.osap.api.http.jobs import build_jobs_router
from src.osap.api.http.knowledge import build_knowledge_router
from src.osap.api.http.news import build_news_router
from src.osap.api.http.notifications import build_notifications_router
from src.osap.api.http.omr import build_omr_router
from src.osap.api.http.persons import build_persons_router
from src.osap.api.http.providers import build_providers_router
from src.osap.api.http.quota import build_quota_router
from src.osap.api.http.search import build_search_router
from src.osap.api.http.seo import build_seo_router
from src.osap.api.http.sessions import build_sessions_router
from src.osap.api.http.shared import (
    _TAGS,
)
from src.osap.api.http.sitemap import build_sitemap_router
from src.osap.api.http.sources import build_sources_router
from src.osap.api.http.support import build_support_router
from src.osap.api.http.system import build_system_router
from src.osap.api.http.votes import build_votes_router
from src.osap.api.http.works import build_works_router
from src.osap.api.http.workspace import build_workspace_router
from src.osap.api.platform import PlatformApi
from src.osap.bootstrap.configuration import load_configuration
from src.osap.bootstrap.container import Container
from src.osap.bootstrap.wiring import wire

if TYPE_CHECKING:
    from src.osap.api.platform._support import KnowledgeStore

VERSION = "3.1"


def _configure_osap_logging() -> None:
    logger = logging.getLogger("osap.api")
    logger.setLevel(logging.INFO)
    if not logger.handlers:
        handler = logging.StreamHandler()
        handler.setFormatter(logging.Formatter("%(levelname)s %(name)s: %(message)s"))
        logger.addHandler(handler)
    logger.propagate = False


def create_platform_app(
    container: Container | None = None,
    knowledge: KnowledgeStore | None = None,
) -> FastAPI:
    """Build the OSAP Platform API (V3.1) over application services."""
    if container is None:
        config = load_configuration(service_name="osap-api")
        container = wire(Container(), configuration=config)
    api = PlatformApi(container, knowledge)
    _configure_osap_logging()
    app = FastAPI(
        title="OSAP REST API",
        description="Public REST API of OSAP (V3.1). Exposes the domain as use cases; never internal components.",
        version="3.1",
        license_info={"name": "MIT", "url": "https://opensource.org/licenses/MIT"},
        contact={"name": "OSAP", "url": "https://app.openmusicrepository.com"},
        openapi_tags=_TAGS,
    )

    ctx = HttpContext(api, container)

    # El editor/reproductor MuseEncore de Chorus carga el MusicXML desde otro origen.
    # Solo se abre CORS para las descargas públicas de representaciones y solo al
    # origen del editor; el resto de la API mantiene su política.
    _viewer_origins = {
        "https://chorus.openmusicrepository.com",
        "http://chorus-app",
        "http://127.0.0.1:9600",
    }
    _visit_origins = {
        "https://openmusicrepository.com",
        "https://www.openmusicrepository.com",
        "https://app.openmusicrepository.com",
        "https://blog.openmusicrepository.com",
        "https://chorus.openmusicrepository.com",
        "http://osap-app",
        "http://chorus-app",
        "http://127.0.0.1:8001",
        "http://127.0.0.1:8400",
        "http://127.0.0.1:9600",
    }

    @app.middleware("http")
    async def chorus_viewer_cors(request: Request, call_next):  # type: ignore[no-untyped-def]
        origin = request.headers.get("origin")
        if request.url.path == "/api/v1/analytics/visit" and origin in _visit_origins:
            if request.method == "OPTIONS":
                from fastapi.responses import Response as _FastAPIResponse

                return _FastAPIResponse(
                    status_code=204,
                    headers={
                        "Access-Control-Allow-Origin": origin,
                        "Access-Control-Allow-Methods": "POST, OPTIONS",
                        "Access-Control-Allow-Headers": "Content-Type",
                        "Access-Control-Max-Age": "86400",
                        "Vary": "Origin",
                    },
                )
            response = await call_next(request)
            response.headers["Access-Control-Allow-Origin"] = origin
            response.headers["Vary"] = "Origin"
            return response

        is_rep_download = request.url.path.startswith("/api/v1/representations/") and "/download" in request.url.path
        is_omr_xml = request.url.path.startswith("/api/v1/omr/jobs/") and (
            request.url.path.endswith("/musicxml") or request.url.path.endswith(".musicxml")
        )
        if request.method == "GET" and (is_rep_download or is_omr_xml) and origin in _viewer_origins:
            response = await call_next(request)
            response.headers["Access-Control-Allow-Origin"] = origin
            response.headers["Vary"] = "Origin"
            return response
        return await call_next(request)



    # --- search model (Search Studio is driven by it) ------------------------



    # --- searches -----------------------------------------------------------



    # --- jobs ---------------------------------------------------------------

    app.include_router(build_jobs_router(ctx))
    app.include_router(build_ads_router(ctx))

    app.include_router(build_providers_router(ctx))

    app.include_router(build_sources_router(ctx))
    app.include_router(build_admin_router(ctx))

    # --- proveedores dinámicos + config (BD operativa de osap-api) -----------









    # --- discovery ----------------------------------------------------------

    app.include_router(build_knowledge_router(ctx))
    app.include_router(build_system_router(ctx))

    app.include_router(build_news_router(ctx))
    app.include_router(build_notifications_router(ctx))
    app.include_router(build_votes_router(ctx))
    app.include_router(build_analytics_router(ctx))

    # --- mantenimiento de usuarios (façade → osap-auth; la BD es de Auth) -----





    # --- compositores (consulta pública + fusión admin) ----------------------





















    app.include_router(build_support_router(ctx))
    app.include_router(build_auth_router(ctx))
    app.include_router(build_collaborators_router(ctx))
    app.include_router(build_contributions_router(ctx))
    app.include_router(build_amigos_router(ctx))



    app.include_router(build_search_router(ctx))
    app.include_router(build_composers_router(ctx))
    app.include_router(build_persons_router(ctx))
    app.include_router(build_works_router(ctx))
    app.include_router(build_workspace_router(ctx))
    app.include_router(build_sessions_router(ctx))
    app.include_router(build_admin_ops_router(ctx))
    app.include_router(build_quota_router(ctx))
    app.include_router(build_omr_router(ctx))

    from src.osap.api.http.collections import build_collections_router

    app.include_router(build_collections_router(ctx))

    # --- capa pública SEO (HTML server-rendered: /composers y /obras) --------
    app.include_router(build_seo_router(ctx))

    # --- sitemaps dinámicos (/sitemap.xml + /sitemaps/{kind}-{page}.xml) ------
    app.include_router(build_sitemap_router(ctx))

    return app
