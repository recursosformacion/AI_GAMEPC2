"""Pruebas del sistema local de estadísticas de visitas (cookieless, multi-sitio)."""

from __future__ import annotations

from typing import TYPE_CHECKING

from fastapi.testclient import TestClient

if TYPE_CHECKING:
    from pathlib import Path

from src.osap.infrastructure.visit_stats_store import (
    VisitStatsStore,
    classify_ua,
    normalize_country,
    normalize_lang,
    normalize_path,
    normalize_referrer,
    normalize_site,
)


def test_normalizers_and_classification() -> None:
    assert normalize_site("blog") == "blog"
    assert normalize_site("CHORUS") == "chorus"
    assert normalize_site("desconocido") == "app"

    assert normalize_path("/obras/index-123/?foo=bar#top") == "/obras/index-123"
    assert normalize_path("https://blog.openmusicrepository.com/articulo/hola/") == "/articulo/hola"
    assert normalize_path("") == "/"

    assert normalize_country("es") == "ES"
    assert normalize_country("XX") == "--"
    assert normalize_country(None) == "--"

    # Referrer mismo sitio -> direct; cross-site -> se conserva; buscadores -> agrupados
    assert normalize_referrer("https://app.openmusicrepository.com/buscar", "app") == "direct"
    assert normalize_referrer("https://blog.openmusicrepository.com/post", "app") == "blog.openmusicrepository.com"
    assert normalize_referrer("https://www.google.es/search?q=partituras", "blog") == "google"
    assert normalize_referrer("https://l.facebook.com/l.php?u=x", "chorus") == "facebook"
    assert normalize_referrer("https://chatgpt.com/", "app") == "chatgpt"

    assert classify_ua("Mozilla/5.0 (compatible; Googlebot/2.1)") == ("bot", True)
    assert classify_ua("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Mobile/15E148") == ("mobile", False)
    assert classify_ua("Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X)") == ("tablet", False)
    assert classify_ua("Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/125.0", 1440) == ("desktop", False)

    assert normalize_lang("ca-ES", "es-ES,es;q=0.9") == "ca"
    assert normalize_lang("", "en-GB,en;q=0.8") == "en"


def test_visit_store_summary_and_site_filtering(tmp_path: Path) -> None:
    store = VisitStatsStore(db_path=tmp_path / "visits.db", salt="test-salt")

    # Mismo visitante entra al blog desde Google y luego navega a app
    store.record_visit(
        site="blog",
        path="/",
        referrer="https://www.google.es/",
        client_ip="1.2.3.4",
        user_agent="Mozilla/5.0 (Windows NT 10.0; Win64; x64)",
        country="ES",
        lang="es",
    )
    store.record_visit(
        site="app",
        path="/convertir-pdf",
        referrer="https://blog.openmusicrepository.com/",
        client_ip="1.2.3.4",
        user_agent="Mozilla/5.0 (Windows NT 10.0; Win64; x64)",
        country="ES",
        lang="es",
    )
    # Segundo visitante entra a Chorus desde móvil en Francia
    store.record_visit(
        site="chorus",
        path="/cover.html",
        referrer="",
        client_ip="5.6.7.8",
        user_agent="Mozilla/5.0 (iPhone; CPU iPhone OS 17_0) Mobile",
        country="FR",
        lang="fr",
    )
    # Bot de Google (excluido por defecto, contado en bot_pageviews)
    store.record_visit(
        site="app",
        path="/obras/index-1",
        referrer="",
        client_ip="66.249.66.1",
        user_agent="Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)",
        country="US",
        lang="en",
    )

    all_stats = store.summary(days=7)
    assert all_stats["totals"]["pageviews"] == 3
    assert all_stats["totals"]["unique_visitors"] == 2
    assert all_stats["totals"]["bot_pageviews"] == 1
    assert {s["site"]: s["pageviews"] for s in all_stats["by_site"]} == {
        "app": 1,
        "blog": 1,
        "chorus": 1,
    }
    assert {c["country"]: c["pageviews"] for c in all_stats["by_country"]} == {"ES": 2, "FR": 1}

    blog_only = store.summary(days=7, site="blog")
    assert blog_only["totals"]["pageviews"] == 1
    assert blog_only["totals"]["unique_visitors"] == 1
    assert blog_only["by_referrer"][0]["referrer"] == "google"

    with_bots = store.summary(days=7, include_bots=True)
    assert with_bots["totals"]["pageviews"] == 4


def test_visit_http_endpoints(tmp_path: Path, monkeypatch) -> None:
    monkeypatch.setenv("OSAP_VISITS_DB_PATH", str(tmp_path / "http_visits.db"))
    from src.osap.api.platform_app import create_platform_app

    app = create_platform_app()
    client = TestClient(app)

    # Beacon con text/plain (como navigator.sendBeacon cross-origin)
    r = client.post(
        "/api/v1/analytics/visit",
        content='{"site":"chorus","path":"/cover.html","referrer":"https://google.com","lang":"ca"}',
        headers={
            "Content-Type": "text/plain",
            "CF-IPCountry": "ES",
            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64)",
            "Origin": "https://chorus.openmusicrepository.com",
        },
    )
    assert r.status_code == 200
    assert r.json()["ok"] is True
    assert r.headers.get("access-control-allow-origin") == "https://chorus.openmusicrepository.com"

    # Las rutas /admin se ignoran
    r_adm = client.post(
        "/api/v1/analytics/visit",
        json={"site": "app", "path": "/admin/funnel"},
    )
    assert r_adm.status_code == 200
    assert r_adm.json().get("ignored") is True

    # Endpoint de consulta exige admin
    r_unauth = client.get("/api/v1/admin/analytics/visits")
    assert r_unauth.status_code == 401
