"""Router de admin: overview y mantenimiento (F5.5)."""

from __future__ import annotations

from datetime import date, timedelta
from typing import TYPE_CHECKING, Any, cast

import pymysql
from fastapi import APIRouter, Header, Response
from pymysql.cursors import DictCursor

from src.osap.api.contracts import (
    AdminOverviewResponse,
    ErrorEnvelope,
    SuccessEnvelope,
)
from src.osap.domain.votes import ForbiddenError, UnauthenticatedError

if TYPE_CHECKING:
    from src.osap.api.http.context import HttpContext


def _fetch_live_metrics(db_cfg: dict[str, Any]) -> dict[str, int]:
    """Métricas operativas vivas (tracción, atribución, proveedores y ficheros reales en R2)."""
    metrics: dict[str, int] = {
        "downloads_7d": 0,
        "downloads_30d": 0,
        "downloads_total": 0,
        "consults_30d": 0,
        "consults_total": 0,
        "works_total": 0,
        "works_with_composer": 0,
        "works_anonymous_traditional": 0,
        "works_without_composer": 0,
        "providers_count": 0,
        "storage_files": 0,
        "storage_bytes": 0,
    }
    host = str(db_cfg.get("host") or "")
    user = str(db_cfg.get("user") or "")
    database = str(db_cfg.get("database") or db_cfg.get("name") or "")
    if not host or not user or not database:
        return metrics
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
        return metrics

    try:
        d7 = (date.today() - timedelta(days=7)).isoformat()
        d30 = (date.today() - timedelta(days=30)).isoformat()
        with conn.cursor() as cur:
            try:
                cur.execute(
                    """
                    SELECT COALESCE(SUM(quantity), 0) AS dl_total,
                           COALESCE(SUM(CASE WHEN day >= %s THEN quantity ELSE 0 END), 0) AS dl_30d,
                           COALESCE(SUM(CASE WHEN day >= %s THEN quantity ELSE 0 END), 0) AS dl_7d
                    FROM analytics_downloads
                    """,
                    (d30, d7),
                )
                row = cur.fetchone() or {}
                metrics["downloads_total"] = int(row.get("dl_total") or 0)
                metrics["downloads_30d"] = int(row.get("dl_30d") or 0)
                metrics["downloads_7d"] = int(row.get("dl_7d") or 0)
            except Exception:
                pass

            try:
                cur.execute(
                    """
                    SELECT COALESCE(SUM(consults), 0) AS c_total,
                           COALESCE(SUM(CASE WHEN day >= %s THEN consults ELSE 0 END), 0) AS c_30d
                    FROM analytics_consults_daily
                    """,
                    (d30,),
                )
                row = cur.fetchone() or {}
                metrics["consults_total"] = int(row.get("c_total") or 0)
                metrics["consults_30d"] = int(row.get("c_30d") or 0)
            except Exception:
                pass

            try:
                cur.execute(
                    """
                    SELECT COUNT(*) AS total_works,
                           SUM(CASE WHEN person_id IS NOT NULL AND person_id <> '' THEN 1 ELSE 0 END) AS with_comp,
                           SUM(
                               CASE WHEN (person_id IS NULL OR person_id = '')
                                    AND LOWER(TRIM(COALESCE(composer_name, ''))) IN (
                                        'anónimo', 'anonimo', 'anonymous',
                                        'tradicional', 'traditional', 'popular',
                                        'folk', 'varios', 'various',
                                        'desconocido', 'unknown'
                                    )
                               THEN 1 ELSE 0 END
                           ) AS anon_trad
                    FROM index_works
                    """
                )
                row = cur.fetchone() or {}
                total_w = int(row.get("total_works") or 0)
                with_c = int(row.get("with_comp") or 0)
                anon_t = int(row.get("anon_trad") or 0)
                metrics["works_total"] = total_w
                metrics["works_with_composer"] = with_c
                metrics["works_anonymous_traditional"] = anon_t
                metrics["works_without_composer"] = max(0, total_w - with_c - anon_t)
            except Exception:
                pass

            try:
                cur.execute("SELECT COUNT(*) AS cnt FROM providers")
                row = cur.fetchone() or {}
                metrics["providers_count"] = int(row.get("cnt") or 0)
            except Exception:
                pass

            try:
                cur.execute(
                    "SELECT COUNT(*) AS cnt, COALESCE(SUM(size_bytes), 0) AS total_bytes "
                    "FROM osap_storage.files"
                )
                row = cur.fetchone() or {}
                metrics["storage_files"] = int(row.get("cnt") or 0)
                metrics["storage_bytes"] = int(row.get("total_bytes") or 0)
            except Exception:
                pass
    finally:
        conn.close()
    return metrics


def build_admin_router(ctx: HttpContext) -> APIRouter:
    from src.osap.api.http import shared as _shared

    router: APIRouter = APIRouter()

    @router.get(
        "/api/v1/admin/overview",
        tags=["Composers"],
        summary="Admin overview (composer review stats + source suggestions)",
        description="Resumen de administración: conteo de compositores por estado de revisión "
        "y número de sugerencias de fuente pendientes. Exige role=admin.",
        response_model=SuccessEnvelope[AdminOverviewResponse] | ErrorEnvelope,
        responses={
            200: _shared._resp("Overview", _shared._example({})),
            401: _shared._UNAUTHORIZED_401,
            403: _shared._FORBIDDEN_403,
        },
    )
    def admin_overview(
        response: Response,
        authorization: str | None = Header(default=None),
    ) -> SuccessEnvelope[object] | ErrorEnvelope:
        try:
            overview = ctx.api.admin_overview(authorization)
        except UnauthenticatedError:
            return ctx.fail(401, response, "UNAUTHORIZED", "Login required")
        except ForbiddenError:
            return ctx.fail(403, response, "FORBIDDEN", "Admin role required")
        return ctx.ok(
            AdminOverviewResponse(
                composers=cast("dict[str, int]", overview["composers"]),
                source_suggestions_pending=cast("int", overview["source_suggestions_pending"]),
                source_suggestions=cast("dict[str, int]", overview["source_suggestions"]),
                storage=cast("dict[str, int]", overview.get("storage", {})),
            )
        )

    @router.get(
        "/api/v1/admin/live-metrics",
        tags=["Composers"],
        summary="Admin live operational metrics",
        description="Métricas vivas del catálogo, tracción (descargas/consultas), atribución "
        "y almacenamiento real en `osap_storage.files`. Exige role=admin.",
        response_model=SuccessEnvelope[object] | ErrorEnvelope,
        responses={
            200: _shared._resp("Live metrics", _shared._example({})),
            401: _shared._UNAUTHORIZED_401,
            403: _shared._FORBIDDEN_403,
        },
    )
    def admin_live_metrics(
        response: Response,
        authorization: str | None = Header(default=None),
    ) -> SuccessEnvelope[object] | ErrorEnvelope:
        try:
            ctx.api._require_admin(authorization)
        except UnauthenticatedError:
            return ctx.fail(401, response, "UNAUTHORIZED", "Login required")
        except ForbiddenError:
            return ctx.fail(403, response, "FORBIDDEN", "Admin role required")
        return ctx.ok(_fetch_live_metrics(ctx.container.op_store_config()))

    return router
