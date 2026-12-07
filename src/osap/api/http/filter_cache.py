"""Caché en memoria con TTL y tamaño acotado para filtros públicos de catálogo.

Acelera las consultas amplias de ``GET /api/v1/composers`` (sin ``review``) y
``GET /api/v1/works/search`` con filtros de época, género e instrumento, que en
casos amplios tardaban ~4-7 s contra ``osap-storage`` e índice.

- Thread-safe (``threading.Lock``) y acotada (LRU por orden de inserción/uso).
- Nunca cachea consultas administrativas (``review``) ni respuestas de error.
- TTL configurable por ``OSAP_FILTER_CACHE_TTL_SECONDS`` (por defecto 300 s;
  ``0`` desactiva la caché).
"""
from __future__ import annotations

from collections import OrderedDict
import copy
import os
import threading
import time
from typing import Any

_DEFAULT_TTL_SECONDS = 300.0
_DEFAULT_MAX_ENTRIES = 512


class FilterTTLCache:
    def __init__(
        self,
        *,
        ttl_seconds: float | None = None,
        max_entries: int = _DEFAULT_MAX_ENTRIES,
    ) -> None:
        self._explicit_ttl = ttl_seconds
        self._max_entries = max(1, int(max_entries))
        self._lock = threading.Lock()
        self._entries: OrderedDict[tuple[Any, ...], tuple[float, Any]] = OrderedDict()

    def ttl_seconds(self) -> float:
        if self._explicit_ttl is not None:
            return max(0.0, float(self._explicit_ttl))
        raw = os.getenv("OSAP_FILTER_CACHE_TTL_SECONDS", "").strip()
        if not raw:
            return _DEFAULT_TTL_SECONDS
        try:
            return max(0.0, float(raw))
        except ValueError:
            return _DEFAULT_TTL_SECONDS

    def get(self, key: tuple[Any, ...]) -> tuple[bool, Any]:
        ttl = self.ttl_seconds()
        if ttl <= 0.0:
            return False, None
        now = time.monotonic()
        with self._lock:
            entry = self._entries.get(key)
            if entry is None:
                return False, None
            stored_at, value = entry
            if now - stored_at >= ttl:
                self._entries.pop(key, None)
                return False, None
            self._entries.move_to_end(key)
            return True, copy.deepcopy(value)

    def set(self, key: tuple[Any, ...], value: Any) -> None:
        ttl = self.ttl_seconds()
        if ttl <= 0.0:
            return
        now = time.monotonic()
        snapshot = copy.deepcopy(value)
        with self._lock:
            self._entries[key] = (now, snapshot)
            self._entries.move_to_end(key)
            while len(self._entries) > self._max_entries:
                self._entries.popitem(last=False)

    def clear(self) -> None:
        with self._lock:
            self._entries.clear()


FILTER_CACHE = FilterTTLCache()


def filter_cache_key(
    namespace: str,
    *,
    q: str | None,
    epoch: int | None,
    genre: int | None,
    instrument: int | None,
    limit: int,
    offset: int,
) -> tuple[Any, ...]:
    return (
        namespace,
        (q or "").strip().lower(),
        epoch,
        genre,
        instrument,
        int(limit),
        int(offset),
    )


def clear_filter_cache() -> None:
    FILTER_CACHE.clear()
