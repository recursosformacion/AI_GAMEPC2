"""Pruebas unitarias de la caché TTL para filtros de compositores y obras."""
from __future__ import annotations

import time

from src.osap.api.http.filter_cache import FilterTTLCache, filter_cache_key


def test_filter_cache_hits_and_isolates_copies() -> None:
    cache = FilterTTLCache(ttl_seconds=60.0, max_entries=4)
    key = filter_cache_key(
        "composers", q=" Bach ", epoch=2, genre=None, instrument=5, limit=50, offset=0
    )
    assert cache.get(key) == (False, None)

    payload = {"items": [{"id": "1", "name": "J. S. Bach"}]}
    cache.set(key, payload)
    payload["items"].append({"id": "2"})

    hit, value = cache.get(key)
    assert hit is True
    assert len(value["items"]) == 1

    # Clave normalizada: mayúsculas/espacios producen hit
    same_key = filter_cache_key(
        "composers", q="bach", epoch=2, genre=None, instrument=5, limit=50, offset=0
    )
    assert cache.get(same_key)[0] is True


def test_filter_cache_expires_and_evicts_lru() -> None:
    cache = FilterTTLCache(ttl_seconds=0.05, max_entries=2)
    k1 = filter_cache_key("works_search", q="", epoch=1, genre=None, instrument=None, limit=30, offset=0)
    k2 = filter_cache_key("works_search", q="", epoch=2, genre=None, instrument=None, limit=30, offset=0)
    k3 = filter_cache_key("works_search", q="", epoch=3, genre=None, instrument=None, limit=30, offset=0)

    cache.set(k1, {"items": [1]})
    cache.set(k2, {"items": [2]})
    assert cache.get(k1)[0] is True  # k1 pasa a más reciente; k2 es LRU
    cache.set(k3, {"items": [3]})
    assert cache.get(k2)[0] is False
    assert cache.get(k1)[0] is True
    assert cache.get(k3)[0] is True

    time.sleep(0.08)
    assert cache.get(k1)[0] is False


def test_filter_cache_disabled_when_ttl_zero() -> None:
    cache = FilterTTLCache(ttl_seconds=0.0)
    key = filter_cache_key("composers", q=None, epoch=None, genre=None, instrument=None, limit=50, offset=0)
    cache.set(key, {"items": []})
    assert cache.get(key) == (False, None)
