"""Level-2 protocol adapter for Zenodo open-access scores and musical datasets.

Consults Zenodo's public REST API (`/api/records`) with the user's query filtered
to score/notation records (MusicXML, MEI, Kern, MIDI, PDF) and normalizes hits and
their downloadable files to the standard OSAP provider contract (`{"works": [...]}`).
"""

from __future__ import annotations

import hashlib
import json
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Any

from src.osap.infrastructure.providers.adapters.generic_provider_adapter import (
    Endpoint,
    ProviderDefinition,
    ProviderFetcher,
    ProviderQuery,
)

_API_BASE = "https://zenodo.org/api/records"
_USER_AGENT = "osap-api/1.0 (https://app.openmusicrepository.com)"
_MAX_LIMIT = 25

_EXT_TO_FORMAT: dict[str, tuple[str, str]] = {
    ".mxl": ("musicxml", "application/vnd.recordare.musicxml"),
    ".musicxml": ("musicxml", "application/vnd.recordare.musicxml+xml"),
    ".xml": ("musicxml", "application/xml"),
    ".mei": ("mei", "application/mei+xml"),
    ".krn": ("kern", "text/x-humdrum"),
    ".mid": ("midi", "audio/midi"),
    ".midi": ("midi", "audio/midi"),
    ".pdf": ("pdf", "application/pdf"),
    ".ly": ("lilypond", "text/x-lilypond"),
    ".abc": ("abc", "text/vnd.abc"),
    ".mscz": ("musescore", "application/x-musescore"),
    ".zip": ("zip", "application/zip"),
}


class ZenodoFetcher(ProviderFetcher):
    """Zenodo REST API -> normalized OSAP contract JSON (`{"works": [...]}`)."""

    def __init__(self, timeout: int = 15) -> None:
        self._timeout = timeout

    def fetch(
        self, definition: ProviderDefinition, endpoint: Endpoint, query: ProviderQuery
    ) -> dict[str, object] | None:
        search_expr = _build_query(query)
        if not search_expr:
            return {"works": []}
        limit = min(int(query.limit) if query.limit else 15, _MAX_LIMIT)
        params = urllib.parse.urlencode(
            {
                "q": search_expr,
                "size": str(limit),
                "sort": "bestmatch",
            }
        )
        request = urllib.request.Request(
            f"{_API_BASE}?{params}",
            headers={"User-Agent": _USER_AGENT, "Accept": "application/json"},
        )
        try:
            with urllib.request.urlopen(request, timeout=self._timeout) as response:  # noqa: S310
                doc = json.loads(response.read())
        except Exception:
            return {"works": []}
        hits = ((doc.get("hits") or {}).get("hits")) if isinstance(doc, dict) else []
        if not isinstance(hits, list):
            return {"works": []}
        return {"works": [_to_work(h) for h in hits if isinstance(h, dict)]}

    def fetch_resource(
        self, definition: ProviderDefinition, endpoint: Endpoint, work_id: str
    ) -> dict[str, object] | None:
        return None


def _build_query(query: ProviderQuery) -> str:
    terms: list[str] = []
    if query.composer:
        terms.append(query.composer.strip())
    if query.title:
        terms.append(query.title.strip())
    elif query.query:
        terms.append(query.query.strip())
    clean = " ".join(t for t in terms if t).strip()
    if not clean:
        return ""
    return f"({clean}) AND (musicxml OR mei OR kern OR score OR \"sheet music\")"


def _to_work(hit: dict[str, Any]) -> dict[str, object]:
    rec_id = str(hit.get("id") or "")
    metadata = hit.get("metadata") if isinstance(hit.get("metadata"), dict) else {}
    links = hit.get("links") if isinstance(hit.get("links"), dict) else {}

    title = str(metadata.get("title") or "Untitled").strip()
    creators = metadata.get("creators") if isinstance(metadata.get("creators"), list) else []
    composer = None
    if creators and isinstance(creators[0], dict):
        name = creators[0].get("name")
        if isinstance(name, str) and name.strip():
            composer = name.strip()

    license_obj = metadata.get("license") if isinstance(metadata.get("license"), dict) else {}
    license_id = str(license_obj.get("id") or metadata.get("access_right") or "").strip() or None
    access_right = str(metadata.get("access_right") or "").lower()
    public_domain = access_right == "open" or (license_id is not None and "cc0" in license_id.lower())
    view_url = str(links.get("self_html") or links.get("html") or (f"https://zenodo.org/records/{rec_id}" if rec_id else "")) or None

    resources: list[dict[str, object]] = []
    files = hit.get("files") if isinstance(hit.get("files"), list) else []
    for f in files:
        if not isinstance(f, dict):
            continue
        key = str(f.get("key") or "").strip()
        if not key:
            continue
        ext = Path(key).suffix.lower()
        fmt_info = _EXT_TO_FORMAT.get(ext)
        if not fmt_info:
            continue
        fmt, mime = fmt_info
        f_links = f.get("links") if isinstance(f.get("links"), dict) else {}
        download_url = str(f_links.get("self") or "") or None
        if not download_url and rec_id:
            download_url = f"https://zenodo.org/api/records/{rec_id}/files/{urllib.parse.quote(key)}/content"
        resources.append(
            {
                "id": f"{rec_id}:{key}" if rec_id else key,
                "format": fmt,
                "mime_type": mime,
                "available": bool(download_url),
                "license": license_id,
                "download_url": download_url,
                "view_url": view_url,
                "thumbnail_url": None,
            }
        )

    if not resources and view_url:
        resources.append(
            {
                "id": rec_id or _stable_id(title),
                "format": "html",
                "mime_type": "text/html",
                "available": False,
                "license": license_id,
                "download_url": view_url,
                "view_url": view_url,
                "thumbnail_url": None,
            }
        )

    return {
        "id": rec_id or _stable_id(title + (composer or "")),
        "title": title,
        "composer": composer,
        "catalogue": str(hit.get("doi") or "") or None,
        "license": license_id,
        "public_domain": public_domain,
        "resources": resources,
    }


def _stable_id(value: str) -> str:
    return hashlib.sha1(value.encode("utf-8", errors="ignore")).hexdigest()[:16]
