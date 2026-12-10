"""Level-2 protocol adapter for The Session (thesession.org).

The Session exposes a clean public JSON API with >40,000 traditional tunes in
ABC notation (`https://thesession.org/tunes/search?q=...&format=json`).
"""

from __future__ import annotations

import hashlib
import json
import urllib.parse
import urllib.request
from typing import Any

from src.osap.infrastructure.providers.adapters.generic_provider_adapter import (
    Endpoint,
    ProviderDefinition,
    ProviderFetcher,
    ProviderQuery,
)

_API_URL = "https://thesession.org/tunes/search"
_USER_AGENT = "osap-api/1.0 (https://app.openmusicrepository.com)"
_MAX_LIMIT = 30


class TheSessionFetcher(ProviderFetcher):
    """The Session tune search -> normalized OSAP contract JSON."""

    def __init__(self, timeout: int = 12) -> None:
        self._timeout = timeout

    def fetch(
        self, definition: ProviderDefinition, endpoint: Endpoint, query: ProviderQuery
    ) -> dict[str, object] | None:
        search_expr = _build_query(query)
        if not search_expr:
            return {"works": []}
        limit = min(int(query.limit) if query.limit else 20, _MAX_LIMIT)
        params = urllib.parse.urlencode(
            {
                "q": search_expr,
                "format": "json",
                "perpage": str(limit),
                "page": str(query.page or 1),
            }
        )
        request = urllib.request.Request(
            f"{_API_URL}?{params}",
            headers={"User-Agent": _USER_AGENT, "Accept": "application/json"},
        )
        try:
            with urllib.request.urlopen(request, timeout=self._timeout) as response:  # noqa: S310
                doc = json.loads(response.read())
        except Exception:
            return {"works": []}
        tunes = doc.get("tunes") if isinstance(doc, dict) else []
        if not isinstance(tunes, list):
            return {"works": []}
        return {"works": [_to_work(t) for t in tunes if isinstance(t, dict)]}

    def fetch_resource(
        self, definition: ProviderDefinition, endpoint: Endpoint, work_id: str
    ) -> dict[str, object] | None:
        return None


def _build_query(query: ProviderQuery) -> str:
    terms: list[str] = []
    if query.title:
        terms.append(query.title.strip())
    elif query.query:
        terms.append(query.query.strip())
    elif query.composer:
        terms.append(query.composer.strip())
    return " ".join(t for t in terms if t).strip()


def _to_work(tune: dict[str, Any]) -> dict[str, object]:
    tune_id = str(tune.get("id") or "").strip()
    name = str(tune.get("name") or "Untitled").strip()
    tune_type = str(tune.get("type") or "").strip()
    title = f"{name} ({tune_type})" if tune_type and tune_type.lower() not in name.lower() else name
    view_url = str(tune.get("url") or (f"https://thesession.org/tunes/{tune_id}" if tune_id else "")) or None
    abc_url = f"https://thesession.org/tunes/{tune_id}/abc" if tune_id else view_url

    return {
        "id": tune_id or _stable_id(title),
        "title": title,
        "composer": "Traditional",
        "catalogue": tune_type or None,
        "license": "Public Domain",
        "public_domain": True,
        "resources": [
            {
                "id": tune_id or _stable_id(title),
                "format": "abc",
                "mime_type": "text/vnd.abc",
                "available": bool(abc_url),
                "license": "Public Domain",
                "download_url": abc_url,
                "view_url": view_url,
                "thumbnail_url": None,
            }
        ],
    }


def _stable_id(value: str) -> str:
    return hashlib.sha1(value.encode("utf-8", errors="ignore")).hexdigest()[:16]
