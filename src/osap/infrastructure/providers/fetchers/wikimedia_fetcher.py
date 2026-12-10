"""Level-2 protocol adapter for Wikimedia Commons sheet music files.

Uses the public MediaWiki API (`commons.wikimedia.org/w/api.php`) with
`generator=search` in the File namespace (`ns=6`) plus `prop=imageinfo` to fetch
direct download URLs, MIME types, and license metadata in a single HTTP request.
"""

from __future__ import annotations

import hashlib
import json
import re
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

_API_URL = "https://commons.wikimedia.org/w/api.php"
_USER_AGENT = "osap-api/1.0 (https://app.openmusicrepository.com)"
_MAX_LIMIT = 25

_EXT_TO_FORMAT: dict[str, tuple[str, str]] = {
    ".pdf": ("pdf", "application/pdf"),
    ".mid": ("midi", "audio/midi"),
    ".midi": ("midi", "audio/midi"),
    ".mxl": ("musicxml", "application/vnd.recordare.musicxml"),
    ".musicxml": ("musicxml", "application/vnd.recordare.musicxml+xml"),
    ".svg": ("svg", "image/svg+xml"),
    ".ly": ("lilypond", "text/x-lilypond"),
}


class WikimediaFetcher(ProviderFetcher):
    """Wikimedia Commons sheet music search -> normalized OSAP contract JSON."""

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
            {
                "action": "query",
                "generator": "search",
                "gsrsearch": search_expr,
                "gsrnamespace": "6",
                "gsrlimit": str(limit),
                "prop": "imageinfo",
                "iiprop": "url|mime|size|extmetadata",
                "format": "json",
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
        pages = ((doc.get("query") or {}).get("pages")) if isinstance(doc, dict) else {}
        if not isinstance(pages, dict):
            return {"works": []}
        ordered = sorted(
            (p for p in pages.values() if isinstance(p, dict)),
            key=lambda p: int(p.get("index") or 9999),
        )
        works = [_to_work(p) for p in ordered]
        return {"works": [w for w in works if w is not None]}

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
    return f'{clean} filetype:pdf ("sheet music" OR score OR partitura OR partition)'


def _clean_title(raw_title: str) -> str:
    title = re.sub(r"^File:", "", raw_title, flags=re.IGNORECASE)
    title = re.sub(r"\.[a-z0-9]{2,8}$", "", title, flags=re.IGNORECASE)
    return title.replace("_", " ").strip() or raw_title


def _meta_val(extmeta: dict[str, Any], key: str) -> str | None:
    entry = extmeta.get(key)
    if isinstance(entry, dict):
        val = entry.get("value")
        if isinstance(val, str):
            text = re.sub(r"<[^>]+>", "", val).strip()
            return text or None
    return None


def _to_work(page: dict[str, Any]) -> dict[str, object] | None:
    raw_title = str(page.get("title") or "").strip()
    imageinfo_list = page.get("imageinfo")
    if not isinstance(imageinfo_list, list) or not imageinfo_list:
        return None
    info = imageinfo_list[0]
    if not isinstance(info, dict):
        return None

    download_url = str(info.get("url") or "").strip() or None
    view_url = str(info.get("descriptionurl") or "").strip() or download_url
    if not download_url:
        return None

    ext = Path(urllib.parse.urlparse(download_url).path).suffix.lower()
    fmt, mime = _EXT_TO_FORMAT.get(ext, ("pdf", str(info.get("mime") or "application/pdf")))

    extmeta = info.get("extmetadata") if isinstance(info.get("extmetadata"), dict) else {}
    license_name = _meta_val(extmeta, "LicenseShortName")
    artist = _meta_val(extmeta, "Artist")
    public_domain = bool(
        license_name and ("public domain" in license_name.lower() or "cc0" in license_name.lower() or "pd" == license_name.lower())
    )

    page_id = str(page.get("pageid") or "") or _stable_id(raw_title)
    title = _clean_title(raw_title)

    return {
        "id": page_id,
        "title": title,
        "composer": artist[:120] if artist else None,
        "catalogue": None,
        "license": license_name,
        "public_domain": public_domain,
        "resources": [
            {
                "id": page_id,
                "format": fmt,
                "mime_type": mime,
                "available": True,
                "license": license_name,
                "download_url": download_url,
                "view_url": view_url,
                "thumbnail_url": None,
            }
        ],
    }


def _stable_id(value: str) -> str:
    return hashlib.sha1(value.encode("utf-8", errors="ignore")).hexdigest()[:16]
