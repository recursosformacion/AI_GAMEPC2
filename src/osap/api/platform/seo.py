"""PlatformApi: mixin de lectura para la capa pública SEO (compositor y obra).

No expone endpoints JSON: alimenta el router HTML (`api/http/seo.py`). Reutiliza el índice
local para las obras (rápido y determinista) y osap-storage para la ficha/biografía de la
persona, igual que el resto de la API pública.
"""

from __future__ import annotations

import re
import unicodedata
from typing import cast

from src.osap.api.platform.core import PlatformApiCore
from src.osap.api.seo.slug import work_canonical_slug
from src.osap.infrastructure.storage.storage_composer_client import StorageComposerError


def _norm_title(value: str) -> str:
    """Normaliza título/compositor para comparar sin acentos, mayúsculas ni puntuación."""
    text = unicodedata.normalize("NFKD", value).encode("ascii", "ignore").decode()
    return re.sub(r"[^a-z0-9]+", " ", text.lower()).strip()


class SeoMixin(PlatformApiCore):
    def seo_alias_target(self, work_id: str) -> str | None:
        """Current id mapped from a previous index id."""
        provider = self._index_provider()
        if provider is None:
            return None
        getter = getattr(provider, "alias_target_id", None)
        return cast("str | None", getter(work_id)) if callable(getter) else None

    def seo_work(self, work_id: str) -> dict[str, object] | None:
        """Ficha de obra del índice local (None si no existe o el índice no responde).

        El índice es la fuente de la ficha pública; los metadatos ampliados
        (descripción, géneros, opus, tonalidad, fuente) deben incorporarse al índice
        durante la sincronización, no resolverse por id contra storage (los ids no
        coinciden entre ambos).
        """
        provider = self._index_provider()
        if provider is None:
            return None
        getter = getattr(provider, "get_work_with_representations", None)
        if not callable(getter):
            return None
        return cast("dict[str, object] | None", getter(work_id))

    def seo_work_legacy(self, work_id: str) -> dict[str, object] | None:
        """Ficha de la instantánea antigua del índice (si existe en legacy_*)."""
        provider = self._index_provider()
        if provider is None:
            return None
        getter = getattr(provider, "get_work_with_representations_legacy", None)
        if not callable(getter):
            return None
        return cast("dict[str, object] | None", getter(work_id))

    def seo_legacy_target(self, work_id: str) -> str | None:
        """Id actual inequívoco para una URL del índice antiguo, si lo hay."""
        provider = self._index_provider()
        if provider is None:
            return None
        getter = getattr(provider, "legacy_target_id", None)
        if not callable(getter):
            return None
        return cast("str | None", getter(work_id))

    def osap_work_details(self, work_id: str) -> dict[str, object] | None:
        """Pide a OSAP (osap-storage) los datos ricos de la obra al abrir la ficha.

        No hay tabla de correspondencias ni JOIN: se busca por título en el contrato HTTP de
        Storage y solo se devuelve si título y compositor coinciden exactamente (normalizados).
        Si no hay coincidencia, se devuelve None y la ficha mantiene los datos del índice.
        """
        sheet = self.seo_work(work_id)
        if not sheet:
            return None
        store = self._container.work_store()
        search = getattr(store, "search_works", None)
        if not callable(search):
            return None
        title = str(sheet.get("title") or "").strip()
        composer = str(sheet.get("composer") or "").strip()
        if not title:
            return None
        try:
            rows = search(title, 10)
        except Exception:  # noqa: BLE001 — la ficha no debe caer por Storage
            return None
        target_title = _norm_title(title)
        target_composer = _norm_title(composer)
        for row in rows or []:
            if not isinstance(row, dict):
                continue
            if _norm_title(str(row.get("title") or "")) != target_title:
                continue
            row_composer = str(row.get("composer") or "").strip()
            if target_composer and _norm_title(row_composer) != target_composer:
                continue
            return row
        return None

    def seo_person(self, person_id: str) -> dict[str, object] | None:
        """Ficha pública de una persona (con biografía). None si no es visible o falla.

        Si la persona fue fusionada (`merged_into`), sigue la cadena hasta la ficha
        canónica visible para que las rutas `/composers/{old_id}/...` emitan 301
        y nunca rompan URLs ya comunicadas.
        """
        current_id = person_id
        seen: set[str] = set()
        for _ in range(5):
            if current_id in seen:
                return None
            seen.add(current_id)
            detail: dict[str, object] | None = None
            try:
                getter = getattr(self.composers(), "get_composer_admin_detail", None)
                detail = getter(current_id) if callable(getter) else None
            except StorageComposerError:
                detail = None
            if detail is None:
                try:
                    detail = self.composers().get_composer_biography(current_id)
                except StorageComposerError:
                    return None
            if detail is None:
                return None
            merged_into = str(detail.get("merged_into") or "").strip()
            if merged_into and merged_into != current_id:
                current_id = merged_into
                continue
            if not bool(detail.get("visible", True)):
                return None
            return detail
        return None

    def seo_person_works(self, person_id: str, limit: int, offset: int) -> dict[str, object]:
        """Obras de una persona: índice local y, si no tiene, fallback a osap-storage."""
        provider = self._index_provider()
        if provider is not None:
            lister = getattr(provider, "list_works_by_person", None)
            if callable(lister):
                data = lister(person_id, limit, offset)
                if isinstance(data, dict) and data.get("items"):
                    return cast("dict[str, object]", data)
        try:
            return self.composers().composer_works(
                person_id, limit, offset, enrich_tags=False
            )
        except StorageComposerError:
            return {"items": [], "total": 0}

    def search_works_index_catalog(
        self,
        query: str,
        *,
        genre: int | None,
        composer: str | None = None,
        editable_only: bool = False,
        limit: int,
        offset: int,
    ) -> dict[str, object]:
        provider = self._index_provider()
        if provider is None:
            return {"items": [], "total": 0}
        searcher = getattr(provider, "search_public_works", None)
        if not callable(searcher):
            return {"items": [], "total": 0}
        data = searcher(
            query,
            genre_id=genre,
            composer=composer,
            editable_only=editable_only,
            limit=limit,
            offset=offset,
        )
        items = data if isinstance(data, list) else []
        counter = getattr(provider, "count_public_works", None)
        total = (
            int(counter(query, genre_id=genre, composer=composer, editable_only=editable_only))
            if callable(counter)
            else len(items)
        )
        return {"items": items, "total": total}

    def index_public_ids_for_storage_resources(
        self, resource_ids: list[int]
    ) -> dict[int, dict[str, object]]:
        provider = self._index_provider()
        if provider is None:
            return {}
        resolver = getattr(provider, "public_ids_for_storage_resources", None)
        if not callable(resolver):
            return {}
        data = resolver(resource_ids)
        return cast("dict[int, dict[str, object]]", data) if isinstance(data, dict) else {}

    def _index_provider(self) -> object | None:
        """Proveedor `index` del catálogo, o None si no está registrado/accesible."""
        try:
            for provider in self._container.catalog_manager().providers():
                if provider.provider_id.value == "index":
                    return provider
        except Exception:  # noqa: BLE001 — la capa SEO nunca debe tumbar la app
            return None
        return None

    # --- novedades (portada) -------------------------------------------------

    def recent_works(self, limit: int) -> list[dict[str, object]]:
        """Obras incorporadas/actualizadas más recientemente, con su ruta pública.

        Lee el índice local (rápido, determinista) y devuelve la ruta canónica
        `/obras/{work_id}/{slug}` para que la portada enlace sin recomputar el slug en el cliente.
        """
        provider = self._index_provider()
        if provider is None:
            return []
        lister = getattr(provider, "list_recent_works", None)
        if not callable(lister):
            return []
        data = lister(limit)
        if not isinstance(data, list):
            return []
        items: list[dict[str, object]] = []
        for row in data:
            if not isinstance(row, dict):
                continue
            work_id = str(row.get("work_id") or "")
            title = str(row.get("title") or "")
            if not work_id or not title:
                continue
            items.append(
                {
                    "work_id": work_id,
                    "title": title,
                    "composer": row.get("composer"),
                    "path": f"/obras/{work_id}/{work_canonical_slug(title)}",
                }
            )
        return items

    # --- sitemap dinámico (Fase 3) -------------------------------------------

    def sitemap_works_total(self) -> int:
        provider = self._index_provider()
        if provider is None:
            return 0
        # Preferir el conteo curado (solo obras con metadatos de calidad); si el proveedor
        # no lo ofrece, caer al total histórico (`count_works`).
        counter = getattr(provider, "count_sitemap_works", None) or getattr(
            provider, "count_works", None
        )
        if not callable(counter):
            return 0
        return int(counter())

    def sitemap_works_page(self, limit: int, offset: int) -> list[dict[str, object]]:
        provider = self._index_provider()
        if provider is None:
            return []
        lister = getattr(provider, "list_sitemap_works", None) or getattr(
            provider, "list_work_sitemap_entries", None
        )
        if not callable(lister):
            return []
        data = lister(limit, offset)
        if not isinstance(data, list):
            return []
        return [item for item in data if isinstance(item, dict)]

    def sitemap_persons_total(self) -> int:
        page = self._sitemap_persons(1, 0)
        total = page.get("total")
        return int(total) if isinstance(total, int) else 0

    def sitemap_persons_page(self, limit: int, offset: int) -> list[dict[str, object]]:
        items = self._sitemap_persons(limit, offset).get("items")
        if not isinstance(items, list):
            return []
        return [item for item in items if isinstance(item, dict)]

    def _sitemap_persons(self, limit: int, offset: int) -> dict[str, object]:
        try:
            data = self.composers().list_persons(("composer",), None, limit, offset, None, public=True)
        except StorageComposerError:
            return {"items": [], "total": 0}
        total = data.get("total")
        return {
            "items": data.get("items") if isinstance(data.get("items"), list) else [],
            "total": total if isinstance(total, int) else 0,
        }
