"""Router público de colecciones temáticas curadas (`osap_storage.curated_collections`).

Sirve `GET /api/v1/collections` (listado de colecciones activas) y
`GET /api/v1/collections/{slug}` (detalle + obras reales del índice filtradas
dinámicamente según los criterios de la colección).
"""

from __future__ import annotations

import json
import os
import re
import tomllib
import unicodedata
from pathlib import Path
from typing import TYPE_CHECKING, Any

import pymysql
from fastapi import APIRouter, Query, Response
from pymysql.cursors import DictCursor

from src.osap.api.contracts import ErrorEnvelope, SuccessEnvelope

if TYPE_CHECKING:
    from src.osap.api.http.shared import HttpContext

_ROOT = Path(__file__).resolve().parents[4]


def _slugify(text: str) -> str:
    s = unicodedata.normalize("NFKD", text or "").encode("ascii", "ignore").decode("ascii").lower()
    return re.sub(r"[^a-z0-9]+", "-", s).strip("-")[:100] or "obra"


def _connect_storage(db_cfg: dict[str, Any]) -> Any:
    host = str(db_cfg.get("host") or "")
    user = str(db_cfg.get("user") or "")
    if not host or not user:
        return None
    try:
        return pymysql.connect(
            host=host,
            port=int(db_cfg.get("port") or 3306),
            user=user,
            password=str(db_cfg.get("password") or ""),
            database="osap_storage",
            charset="utf8mb4",
            cursorclass=DictCursor,
            connect_timeout=2,
            read_timeout=3,
        )
    except Exception:
        return None


def _row_to_collection(row: dict[str, Any]) -> dict[str, object]:
    faq: list[dict[str, str]] = []
    raw_faq = row.get("faq_json")
    if isinstance(raw_faq, str) and raw_faq.strip():
        try:
            parsed = json.loads(raw_faq)
            if isinstance(parsed, list):
                faq = [
                    {"q": str(x.get("q") or ""), "a": str(x.get("a") or "")}
                    for x in parsed
                    if isinstance(x, dict) and x.get("q") and x.get("a")
                ]
        except Exception:
            faq = []
    return {
        "slug": str(row.get("slug") or ""),
        "title": str(row.get("title") or ""),
        "subtitle": str(row.get("subtitle") or ""),
        "editorial_text": str(row.get("editorial_text") or ""),
        "filter_query": str(row.get("filter_query") or ""),
        "filter_composer": str(row.get("filter_composer") or ""),
        "filter_editable": bool(row.get("filter_editable")),
        "faq": faq,
        "blog_url": str(row.get("blog_url") or "") or None,
    }


def list_active_collections(db_cfg: dict[str, Any]) -> list[dict[str, object]]:
    conn = _connect_storage(db_cfg)
    if conn is None:
        return []
    try:
        with conn.cursor() as cur:
            cur.execute(
                "SELECT slug, title, subtitle, editorial_text, filter_query, filter_composer, "
                "filter_editable, faq_json, blog_url "
                "FROM curated_collections WHERE active = 1 ORDER BY sort_order, id"
            )
            return [_row_to_collection(dict(r)) for r in cur.fetchall()]
    except Exception:
        return []
    finally:
        conn.close()


def get_collection_by_slug(db_cfg: dict[str, Any], slug: str) -> dict[str, object] | None:
    conn = _connect_storage(db_cfg)
    if conn is None:
        return None
    try:
        with conn.cursor() as cur:
            cur.execute(
                "SELECT slug, title, subtitle, editorial_text, filter_query, filter_composer, "
                "filter_editable, faq_json, blog_url "
                "FROM curated_collections WHERE slug = %s AND active = 1 LIMIT 1",
                (slug,),
            )
            row = cur.fetchone()
            return _row_to_collection(dict(row)) if row else None
    except Exception:
        return None
    finally:
        conn.close()


def build_collections_router(ctx: HttpContext) -> APIRouter:
    from src.osap.api.http import shared as _shared

    router = APIRouter()

    @router.get(
        "/api/v1/collections",
        tags=["Collections"],
        summary="List curated thematic collections",
        response_model=SuccessEnvelope[object] | ErrorEnvelope,
        responses=_shared._standard_errors(),
    )
    def list_collections() -> SuccessEnvelope[object]:
        return ctx.ok({"items": list_active_collections(ctx.container.op_store_config())})

    @router.get(
        "/api/v1/collections/{slug}",
        tags=["Collections"],
        summary="Get curated collection detail with live works",
        response_model=SuccessEnvelope[object] | ErrorEnvelope,
        responses=_shared._standard_errors(),
    )
    def get_collection(
        slug: str,
        response: Response,
        limit: int = Query(default=30, ge=1, le=60),
        offset: int = Query(default=0, ge=0),
    ) -> SuccessEnvelope[object] | ErrorEnvelope:
        col = get_collection_by_slug(ctx.container.op_store_config(), slug)
        if col is None:
            return ctx.fail(404, response, "NOT_FOUND", "Collection not found")
        res = ctx.api.search_works_index_catalog(
            str(col.get("filter_query") or ""),
            genre=None,
            composer=str(col.get("filter_composer") or "") or None,
            editable_only=bool(col.get("filter_editable")),
            limit=limit,
            offset=offset,
        )
        raw_items = res.get("items")
        items_out: list[dict[str, object]] = []
        if isinstance(raw_items, list):
            for it in raw_items:
                if not isinstance(it, dict):
                    continue
                row = dict(it)
                if not row.get("slug") and row.get("title"):
                    row["slug"] = _slugify(str(row["title"]))
                items_out.append(row)
        total_raw = res.get("total")
        total = int(total_raw) if isinstance(total_raw, (int, str)) else len(items_out)
        return ctx.ok({"collection": col, "items": items_out, "total": total})

    return router
