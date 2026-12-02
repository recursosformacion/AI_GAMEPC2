"""Renderer Jinja2 de las páginas públicas SEO.

Carga las plantillas de `src/osap/api/templates/` y expone funciones tipadas. El entorno
se construye una sola vez (autoescape activado).
"""

from __future__ import annotations

from pathlib import Path
from typing import TYPE_CHECKING

from jinja2 import Environment, FileSystemLoader, select_autoescape

if TYPE_CHECKING:
    from src.osap.api.seo.views import PersonView, WorkView
    from src.osap.api.seo.views_amigos import ArticleView, GroupView

_TEMPLATES_DIR = Path(__file__).resolve().parent.parent / "templates"
_ENV: Environment | None = None


def _env() -> Environment:
    global _ENV
    if _ENV is None:
        _ENV = Environment(
            loader=FileSystemLoader(str(_TEMPLATES_DIR)),
            autoescape=select_autoescape(["html", "xml"]),
            trim_blocks=True,
            lstrip_blocks=True,
        )
    return _ENV


def set_render_flags(*, read_only: bool) -> None:
    """Fija banderas de proceso que usan las plantillas (avisos de solo lectura)."""
    _env().globals["read_only"] = read_only


def render_work(view: WorkView) -> str:
    return _env().get_template("work.html").render(view=view, canonical_url=view.canonical_url)


def render_representation(view: dict[str, object]) -> str:
    return _env().get_template("representation.html").render(
        view=view, canonical_url=view.get("canonical_url", "")
    )


def render_person(view: PersonView) -> str:
    return _env().get_template("composer.html").render(view=view, canonical_url=view.canonical_url)


def render_not_found() -> str:
    return _env().get_template("not_found.html").render()


def render_composers(
    items: list[dict[str, object]],
    page: int,
    pages: int,
    total: int,
    canonical_url: str,
    query: str | None = None,
    *,
    epochs: list[dict[str, object]] | None = None,
    genres: list[dict[str, object]] | None = None,
    instruments: list[dict[str, object]] | None = None,
    selected_epoch: int | None = None,
    selected_genre: int | None = None,
    selected_instrument: int | None = None,
) -> str:
    return _env().get_template("composers.html").render(
        items=items,
        page=page,
        pages=pages,
        total=total,
        canonical_url=canonical_url,
        q=query or "",
        epochs=epochs or [],
        genres=genres or [],
        instruments=instruments or [],
        selected_epoch=selected_epoch,
        selected_genre=selected_genre,
        selected_instrument=selected_instrument,
    )


def render_amigos_group(view: GroupView) -> str:
    return _env().get_template("amigos_group.html").render(view=view, canonical_url=view.canonical_url)


def render_amigos_article(view: ArticleView) -> str:
    return _env().get_template("amigos_article.html").render(
        view=view, canonical_url=view.canonical_url
    )


def render_sitemap_index(sitemaps: list[str]) -> str:
    return _env().get_template("sitemap_index.xml").render(sitemaps=sitemaps)


def render_sitemap_urlset(urls: list[tuple[str, str | None]]) -> str:
    entries = [{"loc": loc, "lastmod": lastmod} for loc, lastmod in urls]
    return _env().get_template("sitemap_urlset.xml").render(urls=entries)
