"""Level-2 protocol adapter for Internet Archive sheet music collections.

Queries `https://archive.org/advancedsearch.php` restricted to sheet music / scores
(including mirrored Library of Congress and university public-domain collections)
and normalizes results to the OSAP provider contract (`{"works": [...]}`).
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

_API_URL = "https://archive.org/advancedsearch.php"
_USER_AGENT = "osap-api/1.0 (https://app.openmusicrepository.com)"
_MAX_LIMIT = 30


class ArchiveOrgFetcher(ProviderFetcher):
    """Internet Archive sheet music search -> normalized OSAP contract JSON."""

    def __init__(self, timeout: int = 15) -> None:
        self._timeout = timeout

    def fetch(
        self, definition: ProviderDefinition, endpoint: Endpoint, query: ProviderQuery
    ) -> dict[str, object] | None:
        search_expr = _build_query(query)
        if not search_expr:
            return {"works": []}
        limit = min(int(query.limit) if query.limit else 20, _MAX_LIMIT)
        params = urllib.parse.urlencode(
            [
                ("q", search_expr),
                ("fl[]", "identifier"),
                ("fl[]", "title"),
                ("fl[]", "creator"),
                ("fl[]", "date"),
                ("fl[]", "licenseurl"),
                ("rows", str(limit)),
                ("page", str(query.page or 1)),
                ("output", "json"),
            ]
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
        docs = ((doc.get("response") or {}).get("docs")) if isinstance(doc, dict) else []
        if not isinstance(docs, list):
            return {"works": []}
        return {"works": [_to_work(d) for d in docs if isinstance(d, dict)]}

    def fetch_resource(
        self, definition: ProviderDefinition, endpoint: Endpoint, work_id: str
    ) -> dict[str, object] | None:
        return None


def _build_query(query: ProviderQuery) -> str:
    terms: list[str] = []
    if query.composer:
        terms.append(f'"{_escape(query.composer.strip())}"')
    if query.title:
        terms.append(f'"{_escape(query.title.strip())}"')
    elif query.query:
        terms.append(_escape(query.query.strip()))
    clean = " AND ".join(t for t in terms if t).strip()
    if not clean:
        return ""
    return f'({clean}) AND (collection:sheetmusic OR subject:"sheet music" OR subject:"scores")'


def _escape(value: str) -> str:
    return value.replace("\\", " ").replace('"', " ").strip()


def _first_str(value: Any) -> str | None:
    if isinstance(value, str) and value.strip():
        return value.strip()
    if isinstance(value, list) and value:
        first = value[0]
        if isinstance(first, str) and first.strip():
            return first.strip()
    return None


def _to_work(doc: dict[str, Any]) -> dict[str, object]:
    identifier = _first_str(doc.get("identifier")) or ""
    title = _first_str(doc.get("title")) or identifier or "Untitled"
    composer = _first_str(doc.get("creator"))
    license_url = _first_str(doc.get("licenseurl"))
    public_domain = bool(
        license_url and ("publicdomain" in license_url.lower() or "cc0" in license_url.lower())
    )

    quoted_id = urllib.parse.quote(identifier) if identifier else ""
    view_url = f"https://archive.org/details/{quoted_id}" if quoted_id else None
    download_url = f"https://archive.org/download/{quoted_id}" if quoted_id else None
    thumb_url = f"https://archive.org/services/img/{quoted_id}" if quoted_id else None

    return {
        "id": identifier or _stable_id(title + (composer or "")),
        "title": title,
        "composer": composer,
        "catalogue": None,
        "license": license_url,
        "public_domain": public_domain,
        "resources": [
            {
                "id": identifier or _stable_id(title),
                "format": "pdf",
                "mime_type": "application/pdf",
                "available": bool(view_url),
                "license": license_url,
                "download_url": download_url,
                "view_url": view_url,
                "thumbnail_url": thumb_url,
            }
        ],
    }


def _stable_id(value: str) -> str:
    return hashlib.sha1(value.encode("utf-8", errors="ignore")).hexdigest()[:16]
