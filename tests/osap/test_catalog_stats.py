"""Tests para el endpoint público /api/v1/system/catalog-stats (app_config cacheado)."""

from __future__ import annotations

import json

from fastapi.testclient import TestClient

from src.osap.api.platform import PlatformApi
from src.osap.api.platform_app import create_platform_app
from src.osap.bootstrap.container import Container


def test_catalog_stats_http_defaults_when_missing() -> None:
    app = create_platform_app(container=Container())
    client = TestClient(app)
    resp = client.get("/api/v1/system/catalog-stats")
    assert resp.status_code == 200
    body = resp.json()
    assert body["success"] is True
    assert body["data"]["works_indexed"] == 0
    assert body["data"]["composers_visible"] == 0


def test_catalog_stats_reads_precalculated_app_config_and_caches() -> None:
    api = PlatformApi(Container())
    payload = {
        "works_indexed": 464625,
        "works_cataloged": 864409,
        "representations_total": 806829,
        "composers_visible": 45284,
        "composers_with_works": 35481,
        "updated_at": "2026-12-11T09:35:00+00:00",
    }
    api._store.set_config("catalog_public_stats", json.dumps(payload))
    stats = api.catalog_stats()
    assert stats.works_indexed == 464625
    assert stats.works_cataloged == 864409
    assert stats.representations_total == 806829
    assert stats.composers_visible == 45284
    assert stats.composers_with_works == 35481
    assert stats.updated_at == "2026-12-11T09:35:00+00:00"
