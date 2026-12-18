"""Sitemaps dinámicos: /sitemap.xml (índice) y /sitemaps/{kind}-{page}.xml.

Sin sitemap, Google no descubre las URLs de obra/compositor aunque el HTML sea correcto.
Las URLs se derivan de la misma fuente que las páginas públicas (índice local + osap-storage)
y los ids/slugs son deterministas, así que el sitemap siempre apunta a URLs canónicas.

Se generan bajo demanda y se cachean en memoria con TTL; el tamaño de página (< 50.000,
límite de Google) es configurable por `OSAP_SITEMAP_PAGE_SIZE`.
"""

from __future__ import annotations

import math
import os
import re
import time
from typing import TYPE_CHECKING

from fastapi import APIRouter, Response

from src.osap.api.seo.render import render_sitemap_index, render_sitemap_urlset
from src.osap.api.seo.slug import person_slug, slugify, work_canonical_slug
from src.osap.api.seo.views import (
    canonical_person_url,
    canonical_work_url,
    public_base_url,
)
from src.osap.api.seo.views_amigos import article_canonical_url, group_canonical_url

if TYPE_CHECKING:
    from collections.abc import Callable

    from src.osap.api.http.context import HttpContext

_DEFAULT_PAGE_SIZE = 20000
_MAX_PAGE_SIZE = 50000
# `list_persons` (osap-storage) limita a 500 por página: el sitemap de personas usa su
# propio tamaño para no pedir páginas que el backend rechazaría.
_DEFAULT_PERSONS_PAGE_SIZE = 500
_MAX_PERSONS_PAGE_SIZE = 500
_FILE_CACHE_TTL = 3600
_INDEX_CACHE_TTL = 600
_NAME_RE = re.compile(r"^(works|persons|static|amigos|priority)-(\d{1,6})\.xml$")
_LASTMOD_RE = re.compile(r"\d{4}-\d{2}-\d{2}")

# Landings públicas indexables de la SPA (menú de contenido). Se excluyen las rutas
# internas que nginx marca `noindex` (studio/composer/activity/admin/viewer/resolution/
# candidates/jobs/knowledge/providers/oidc/corrections). Las páginas de entidad
# (/obra, /compositor) van en sus propios sub-sitemaps.
_STATIC_PATHS: tuple[str, ...] = (
    "/",
    "/discover",
    "/explore",
    "/composers",
    "/epochs",
    "/genres",
    "/catalogues",
    "/instruments",
    "/ensembles",
    "/catalog",
    "/sources",
    "/support",
    "/collaborators",
    "/about",
    "/about/how-it-works",
    "/herramientas",
    "/convertir-pdf",
    "/manual-omr.html",
    "/para-compositores",
    "/colecciones",
    "/colecciones/partituras-corales-satb",
    "/colecciones/bach-musicxml",
    "/colecciones/polifonia-renacimiento-espanol",
    "/colecciones/guitarra-clasica",
    "/colecciones/musica-navidad-coro",
    "/colecciones/cuartetos-y-camara",
    "/amigos",
    "/amigos/corales",
    "/amigos/eventos",
    "/amigos/articulos",
    # Manual de usuario (HTML estático en `web/public/manual/<lang>/`).
    "/manual/es/",
    "/manual/ca/",
    "/manual/fr/",
    "/manual/en/",
    "/manual/de/",
)

# Obras con tráfico histórico que no entran en el sitemap curado por no alcanzar
# el umbral de campos ricos. Se publican en un sub-sitemap pequeño y explícito para
# que Google tenga una vía directa sin abrir el sitemap a todo el catálogo.
_PRIORITY_WORK_PATHS: tuple[str, ...] = (
    "/obras/index-394249/salus-et-gloria",
    "/obras/index-761/pas-de-deux-from-the-nutcracker-cello-and-piano",
    "/obras/index-15881/pai-nosso",
    "/obras/index-489171/verlorene-jugend-op-104-no-4-johannes-brahms",
    "/obras/index-173636/i-can-t-be-talkin-of-love",
    "/obras/index-174808/in-pace-in-idipsum",
    "/obras/index-386873/ave-verum",
    "/obras/index-286090/guitar-quartet-no-4-6-op-5-ms-31-33",
    "/obras/index-5639/the-lord-is-king-and-hath-put-on-glorious-apparel",
    "/obras/index-17057/mein-g-muth-ist-mir-verwirret",
    "/obras/index-26383/einsteins-f-t-julian-alles-ist-relativ",
    "/obras/index-2526/intenerite-voi-angelo-notari",
)
_PRIORITY_LASTMOD = "2026-12-02"

_CACHE: dict[str, tuple[float, str]] = {}


def _page_size() -> int:
    raw = os.environ.get("OSAP_SITEMAP_PAGE_SIZE", "")
    size = int(raw) if raw.isdigit() else _DEFAULT_PAGE_SIZE
    return max(1, min(size, _MAX_PAGE_SIZE))


def _persons_page_size() -> int:
    raw = os.environ.get("OSAP_SITEMAP_PERSONS_PAGE_SIZE", "")
    size = int(raw) if raw.isdigit() else _DEFAULT_PERSONS_PAGE_SIZE
    return max(1, min(size, _MAX_PERSONS_PAGE_SIZE))


def _xml(body: str, ttl: int) -> Response:
    return Response(
        content=body,
        media_type="application/xml",
        headers={"Cache-Control": f"public, max-age={ttl}, stale-while-revalidate=86400"},
    )


def _cached(key: str, ttl: int, build: Callable[[], str]) -> str:
    now = time.monotonic()
    entry = _CACHE.get(key)
    if entry is not None and now - entry[0] < ttl:
        return entry[1]
    body = build()
    _CACHE[key] = (now, body)
    return body


def _lastmod(value: object) -> str | None:
    text = str(value or "")
    return text[:10] if _LASTMOD_RE.match(text) else None


def _max_works_pages() -> int:
    raw = os.environ.get("OSAP_SITEMAP_MAX_WORKS_PAGES", "1").strip()
    return int(raw) if raw.isdigit() else 1


def _max_persons_pages() -> int:
    raw = os.environ.get("OSAP_SITEMAP_MAX_PERSONS_PAGES", "5").strip()
    return int(raw) if raw.isdigit() else 5


def _sitemap_index(ctx: HttpContext) -> str:
    base = public_base_url()
    works_size = _page_size()
    persons_size = _persons_page_size()
    works_total = ctx.api.sitemap_works_total()
    works_pages = math.ceil(works_total / works_size) if works_total else 0
    max_w = _max_works_pages()
    if max_w > 0:
        works_pages = min(works_pages, max_w)
    while works_pages > 1:
        tail = ctx.api.sitemap_works_page(1, (works_pages - 1) * works_size)
        if any(str(row.get("work_id") or "") and str(row.get("title") or "") for row in tail):
            break
        works_pages -= 1
    persons_pages = math.ceil(ctx.api.sitemap_persons_total() / persons_size)
    max_p = _max_persons_pages()
    if max_p > 0:
        persons_pages = min(persons_pages, max_p)
    refs: list[str] = []
    # Landings editoriales y obras prioritarias primero para maximizar eficiencia de rastreo.
    if _STATIC_PATHS:
        refs.append(f"{base}/sitemaps/static-1.xml")
    if _PRIORITY_WORK_PATHS:
        refs.append(f"{base}/sitemaps/priority-1.xml")
    if ctx.api.sitemap_amigos_groups() or ctx.api.sitemap_amigos_articles():
        refs.append(f"{base}/sitemaps/amigos-1.xml")
    refs += [f"{base}/sitemaps/works-{page}.xml" for page in range(1, works_pages + 1)]
    refs += [f"{base}/sitemaps/persons-{page}.xml" for page in range(1, persons_pages + 1)]
    return render_sitemap_index(refs)


def _works_urlset(ctx: HttpContext, page: int) -> str:
    size = _page_size()
    rows = ctx.api.sitemap_works_page(size, (page - 1) * size)
    urls: list[tuple[str, str | None]] = []
    for row in rows:
        work_id = str(row.get("work_id") or "")
        title = str(row.get("title") or "")
        if not work_id or not title:
            continue
        urls.append(
            (
                canonical_work_url(work_id, work_canonical_slug(title)),
                _lastmod(row.get("updated_at")),
            )
        )
    return render_sitemap_urlset(urls)


def _persons_urlset(ctx: HttpContext, page: int) -> str:
    size = _persons_page_size()
    rows = ctx.api.sitemap_persons_page(size, (page - 1) * size)
    urls: list[tuple[str, str | None]] = []
    for row in rows:
        person_id = str(row.get("id") or "")
        name = str(row.get("name") or "")
        if not person_id or not name:
            continue
        updated = row.get("updated_at")
        lastmod = str(updated)[:10] if updated else None
        urls.append((canonical_person_url(person_id, person_slug(name)), lastmod))
    return render_sitemap_urlset(urls)


def _static_urlset(_ctx: HttpContext, page: int) -> str:
    if page != 1:
        return render_sitemap_urlset([])
    base = public_base_url()
    urls: list[tuple[str, str | None]] = [(f"{base}{path}", None) for path in _STATIC_PATHS]
    return render_sitemap_urlset(urls)


def _amigos_urlset(ctx: HttpContext, page: int) -> str:
    """Una única página con los grupos activos y sus artículos PUBLICADOS.

    Nunca se indexan borradores, pendientes ni retirados (solo se listan grupos activos y
    artículos `published`), de modo que el sitemap solo contiene URLs públicas reales.
    """
    if page != 1:
        return render_sitemap_urlset([])
    urls: list[tuple[str, str | None]] = []
    for group in ctx.api.sitemap_amigos_groups():
        group_id = str(group.get("id") or "")
        slug = str(group.get("slug") or "")
        if not group_id or not slug:
            continue
        urls.append((group_canonical_url(group_id, slug), _lastmod(group.get("updated_at"))))
    for article in ctx.api.sitemap_amigos_articles():
        article_id = str(article.get("id") or "")
        title = str(article.get("title") or "")
        if not article_id or not title:
            continue
        urls.append(
            (
                article_canonical_url(article_id, slugify(title) or "articulo"),
                _lastmod(article.get("updated_at")),
            )
        )
    return render_sitemap_urlset(urls)


def _priority_urlset(ctx: HttpContext, page: int) -> str:
    if page != 1:
        return ""
    base = public_base_url().rstrip("/")
    urls: list[tuple[str, str | None]] = [
        (f"{base}{path}", _PRIORITY_LASTMOD) for path in _PRIORITY_WORK_PATHS
    ]
    return render_sitemap_urlset(urls)


def build_sitemap_router(ctx: HttpContext) -> APIRouter:
    router: APIRouter = APIRouter()

    @router.get("/sitemap_index.xml", include_in_schema=False)
    @router.get("/sitemap.xml", include_in_schema=False)
    def sitemap_index() -> Response:
        body = _cached("index", _INDEX_CACHE_TTL, lambda: _sitemap_index(ctx))
        return Response(
            content=body,
            media_type="application/xml",
            headers={"Cache-Control": "public, max-age=60"},
        )

    @router.get("/sitemaps/{name}", include_in_schema=False)
    def sitemap_file(name: str) -> Response:
        match = _NAME_RE.fullmatch(name)
        if match is None:
            return Response(status_code=404)
        kind, page = match.group(1), int(match.group(2))
        if page < 1:
            return Response(status_code=404)
        key = f"{kind}-{page}"

        def build() -> str:
            if kind == "works":
                return _works_urlset(ctx, page)
            if kind == "persons":
                return _persons_urlset(ctx, page)
            if kind == "amigos":
                return _amigos_urlset(ctx, page)
            if kind == "priority":
                return _priority_urlset(ctx, page)
            return _static_urlset(ctx, page)

        body = _cached(key, _FILE_CACHE_TTL, build)
        # Una página fuera de rango no produce <url>: no debe cachearse como vacía válida.
        if "<url>" not in body:
            _CACHE.pop(key, None)
            return Response(status_code=404)
        return _xml(body, _FILE_CACHE_TTL)

    return router




