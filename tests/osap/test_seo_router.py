"""Tests del router público SEO (HTML server-rendered de /compositor y /obra)."""

from __future__ import annotations

import json
import re

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from src.osap.api.http.context import HttpContext
from src.osap.api.http.seo import build_seo_router

_BASE = "https://app.openmusicrepository.com"

_WORK: dict[str, object] = {
    "work_id": "index-7",
    "title": "Ave verum corpus",
    "composer": "Wolfgang Amadeus Mozart",
    "composer_id": "person-1",
    "catalogue": "KV 618",
    "year": 1791,
    "instrumentation": "coro",
    "representations": [
        {
            "provider": "omr",
            "format": "musicxml",
            "url": "https://storage.openmusicrepository.com/api/download/9",
            "downloadable": True,
        },
        {
            "provider": "imslp",
            "format": "pdf",
            "url": "https://imslp.org/wiki/Ave_verum",
            "downloadable": False,
        },
    ],
}

_PERSON: dict[str, object] = {
    "id": "person-1",
    "name": "Wolfgang Amadeus Mozart",
    "birth_year": "1756",
    "death_year": "1791",
    "biography_era": "Clasicismo",
    "biography_nationality": "Austria",
    "biography_summary": "Compositor austriaco.",
    "biography_key_works": ["Ave verum corpus"],
    "visible": True,
}

_WORKS: dict[str, object] = {
    "items": [
        {"work_id": "index-7", "title": "Ave verum corpus", "catalogue": "KV 618"},
        {"work_id": "index-8", "title": "Réquiem", "catalogue": None},
    ],
    "total": 2,
}


class _FakeApi:
    def __init__(
        self,
        work: dict[str, object] = _WORK,
        person: dict[str, object] = _PERSON,
        works: dict[str, object] = _WORKS,
    ) -> None:
        self._work = work
        self._person = person
        self._works = works
        self._legacy: dict[str, object] | None = None
        self._legacy_target: str | None = None
        self._collision: dict[str, object] | None = None
        self._alias_target: str | None = None

    def seo_work(self, work_id: str | None) -> dict[str, object] | None:
        if work_id == self._work.get("work_id"):
            return self._work
        if self._collision and work_id == self._collision.get("work_id"):
            return self._collision
        return None

    def seo_alias_target(self, work_id: str) -> str | None:
        return self._alias_target

    def seo_work_legacy(self, work_id: str | None) -> dict[str, object] | None:
        return self._legacy if work_id == (self._legacy or {}).get("work_id") else None

    def seo_legacy_target(self, work_id: str) -> str | None:
        return self._legacy_target

    def seo_person(self, person_id: str) -> dict[str, object] | None:
        return self._person if person_id == self._person.get("id") else None

    def list_composers(
        self,
        q: str | None,
        limit: int,
        offset: int,
        review: str | None = None,
        public: bool = False,
        *,
        epoch: int | None = None,
        genre: int | None = None,
        instrument: int | None = None,
    ) -> dict[str, object]:
        return {
            "items": [
                {
                    "id": "person-1",
                    "name": "Wolfgang Amadeus Mozart",
                    "birth_year": "1756",
                    "death_year": "1791",
                    "biography_nationality": "Austria",
                    "biography_summary": "Compositor austriaco.",
                    "roles": ["composer", "arranger"],
                    "works_count": 0,
                }
            ],
            "total": 1,
        }

    def index_works_counts(self, person_ids: list[str]) -> dict[str, int]:
        return {person_id: 0 for person_id in person_ids}

    def list_epochs(self) -> list[dict[str, object]]:
        return [{"id": 4, "title": "Barroco"}]

    def list_genres(self) -> list[dict[str, object]]:
        return [{"id": 7, "name": "Música sacra"}]

    def list_instruments(self) -> list[dict[str, object]]:
        return [{"id": 12, "name_es": "Órgano"}]

    def seo_person_works(self, person_id: str, limit: int, offset: int) -> dict[str, object]:
        return self._works if person_id == self._person.get("id") else {"items": [], "total": 0}

    def record_work_consult(self, *, work_id: str, provider: str = "", fmt: str = "") -> None:
        """No-op: la analítica no forma parte de lo que verifica este router."""
        return None

    def get_representation_download(self, rep_id: str) -> dict[str, object] | None:
        base = {
            "title": "Ave verum corpus",
            "composer": "Wolfgang Amadeus Mozart",
            "catalogue": "KV 618",
            "format": "musicxml",
            "work_id": "7",
        }
        if rep_id == "idx-7-omr-9-musicxml":
            return {**base, "provider": "omr",
                    "download_url": "https://storage.example/api/download/9", "view_url": None}
        if rep_id == "idx-7-cpdl-9-musicxml":
            return {
                **base,
                "provider": "cpdl",
                "download_url": None,
                "view_url": "https://www.cpdl.org/wiki/index.php/Special:FilePath/x.mxl",
            }
        return None


def _client(api: _FakeApi) -> TestClient:
    app = FastAPI()
    app.include_router(build_seo_router(HttpContext(api=api, container=object())))  # type: ignore[arg-type]
    return TestClient(app)


@pytest.fixture(autouse=True)
def _fixed_base_url(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("OSAP_PUBLIC_BASE_URL", _BASE)


@pytest.fixture()
def client() -> TestClient:
    return _client(_FakeApi())


def _json_ld(html: str) -> dict[str, object]:
    match = re.search(r'<script type="application/ld\+json">(.*?)</script>', html, re.S)
    assert match is not None, "no se encontró JSON-LD"
    return json.loads(match.group(1))


def test_composers_sin_busqueda_no_lista_todo_el_catalogo(client: TestClient) -> None:
    resp = client.get("/composers")
    assert resp.status_code == 200
    assert "Busca un compositor" in resp.text
    assert '<ul class="list-card">' not in resp.text
    assert "Puedes buscar solo con los filtros" in resp.text


def test_composers_busqueda_incluye_personas_sin_obras(client: TestClient) -> None:
    resp = client.get("/composers?q=Mozart")
    assert resp.status_code == 200
    assert "Wolfgang Amadeus Mozart" in resp.text
    assert "Sin obras" in resp.text
    assert "Arreglista" in resp.text
    assert "Compositor austriaco." in resp.text


def test_composers_filtros_epoca_genero_e_instrumento(client: TestClient) -> None:
    resp = client.get("/composers?epoch=4&genre=7&instrument=12")
    assert resp.status_code == 200
    assert "Wolfgang Amadeus Mozart" in resp.text
    assert "Sin obras" in resp.text
    assert 'value="4" selected' in resp.text
    assert 'value="7" selected' in resp.text
    assert 'value="12" selected' in resp.text


def test_obra_sin_slug_redirige_al_canonico(client: TestClient) -> None:
    resp = client.get("/obras/index-7", follow_redirects=False)
    assert resp.status_code == 301
    assert resp.headers["location"] == "/obras/index-7/ave-verum-corpus"


def test_obra_slug_incorrecto_redirige_al_canonico(client: TestClient) -> None:
    resp = client.get("/obras/index-7/cualquier-cosa", follow_redirects=False)
    assert resp.status_code == 301
    assert resp.headers["location"] == "/obras/index-7/ave-verum-corpus"


def test_pagina_de_obra_tiene_html_real_y_metadatos(client: TestClient) -> None:
    resp = client.get("/obras/index-7/ave-verum-corpus")
    assert resp.status_code == 200
    assert resp.headers["content-type"].startswith("text/html")
    assert "<h1>Ave verum corpus</h1>" in resp.text
    assert (
        f'<link rel="canonical" href="{_BASE}/obras/index-7/ave-verum-corpus" />'
        in resp.text
    )
    assert "Wolfgang Amadeus Mozart" in resp.text
    assert 'href="/composers/person-1/wolfgang-amadeus-mozart"' in resp.text
    # La ficha HTML es la página normal: ya no hay CTA para abrirla en la app.
    assert 'href="/app/obras/7"' not in resp.text
    assert "Ver en la app" not in resp.text
    assert "KV 618" in resp.text
    # Recursos: el fichero servible se enlaza; el externo (IMSLP) lleva al sitio del
    # proveedor, porque el fichero crudo responde 403.
    assert "https://storage.openmusicrepository.com/api/download/9" in resp.text
    assert "https://imslp.org/wiki/Ave_verum" not in resp.text
    assert 'href="https://imslp.org/"' in resp.text
    assert "Abrir en imslp" in resp.text


def test_rutas_antiguas_redirigen_301(client: TestClient) -> None:
    """Las URLs anteriores (/obra, /compositor) redirigen a las públicas de la app."""
    work = client.get("/obra/index-7/ave-verum-corpus", follow_redirects=False)
    assert work.status_code == 301
    assert work.headers["location"] == "/obras/index-7/ave-verum-corpus"
    legacy_compatible = client.get("/obra/index-7/ave-verum", follow_redirects=False)
    assert legacy_compatible.status_code == 301
    assert legacy_compatible.headers["location"] == "/obras/index-7/ave-verum-corpus"
    legacy_bad_slug = client.get("/obra/index-7/otro-slug", follow_redirects=False)
    assert legacy_bad_slug.status_code == 410
    person = client.get("/compositor/person-1/wolfgang-amadeus-mozart", follow_redirects=False)
    assert person.status_code == 301
    assert person.headers["location"] == "/composers/person-1/wolfgang-amadeus-mozart"


def test_obra_sin_pagina_de_compositor_no_enlaza_404() -> None:
    """Compositores anónimos sin página SSR: se muestra el nombre, sin enlace que dé 404."""
    work = {**_WORK, "composer_id": "anonimo", "composer": "Anónimo"}
    client = _client(_FakeApi(work=work))
    resp = client.get("/obras/index-7/ave-verum-corpus")
    assert resp.status_code == 200
    assert "/composers/anonimo/" not in resp.text
    assert "Anónimo" in resp.text


def test_representacion_descargable_tiene_canonical_y_descarga(client: TestClient) -> None:
    resp = client.get("/representacion/idx-7-omr-9-musicxml")
    assert resp.status_code == 200
    assert (
        f'<link rel="canonical" href="{_BASE}/representacion/idx-7-omr-9-musicxml" />'
        in resp.text
    )
    assert "https://storage.example/api/download/9" in resp.text
    assert "Descargar" in resp.text
    assert '<a href="/obras/index-7/' in resp.text


def test_representacion_externa_enlaza_al_sitio_del_proveedor(client: TestClient) -> None:
    """CPDL: nunca al fichero crudo (403), siempre al sitio del proveedor."""
    resp = client.get("/representacion/idx-7-cpdl-9-musicxml")
    assert resp.status_code == 200
    assert "Special:FilePath" not in resp.text
    assert 'href="https://www.cpdl.org/"' in resp.text
    assert "Abrir en cpdl" in resp.text


def test_representacion_inexistente_404(client: TestClient) -> None:
    assert client.get("/representacion/no-existe").status_code == 404


def test_pagina_de_obra_json_ld_es_music_composition(client: TestClient) -> None:
    payload = _json_ld(
        client.get("/obras/index-7/ave-verum-corpus").text
    )
    graph = payload["@graph"]
    assert isinstance(graph, list)
    composition = next(node for node in graph if node["@type"] == "MusicComposition")
    assert composition["name"] == "Ave verum corpus"
    assert composition["composer"]["name"] == "Wolfgang Amadeus Mozart"
    assert composition["identifier"] == "KV 618"
    crumbs = next(node for node in graph if node["@type"] == "BreadcrumbList")
    assert len(crumbs["itemListElement"]) == 4


def test_obra_desconocida_404_html(client: TestClient) -> None:
    resp = client.get("/obras/index-999/lo-que-sea")
    assert resp.status_code == 404
    assert resp.headers["content-type"].startswith("text/html")
    assert "No encontrado" in resp.text
    assert "NOT_FOUND" not in resp.text
    # Un 404 nunca debe invitar a indexar ni declarar canonical.
    assert 'name="robots" content="noindex, nofollow"' in resp.text
    assert 'rel="canonical"' not in resp.text


def test_titulo_con_script_no_rompe_json_ld() -> None:
    malicious = dict(_WORK)
    malicious["title"] = "Ave </script><script>alert(1)</script>"
    client = _client(_FakeApi(work=malicious))
    html = client.get("/obras/index-7", follow_redirects=True).text
    assert "</script><script>alert(1)" not in html
    assert "\\u003c/script\\u003e" in html
    payload = _json_ld(html)
    composition = next(node for node in payload["@graph"] if node["@type"] == "MusicComposition")
    assert composition["name"] == "Ave </script><script>alert(1)</script>"


def test_obra_con_descripcion_genero_y_fuente_en_html_y_json_ld() -> None:
    work = {
        **_WORK,
        "description": "Motete eucarístico para coro y orquesta.",
        "genres": ["Música Sacra / Himnología"],
        "musical_key": "D mayor",
        "source_url": "https://imslp.org/wiki/Ave_verum_corpus,_K.618_(Mozart,_Wolfgang_Amadeus)",
        "public_domain": True,
        "opus": "K. 618",
        "epoch": "Clasicismo",
    }
    client = _client(_FakeApi(work=work))
    resp = client.get("/obras/index-7/ave-verum-corpus")
    assert resp.status_code == 200
    assert "Sobre la obra" in resp.text
    assert "Motete eucarístico para coro y orquesta." in resp.text
    assert "Música Sacra / Himnología" in resp.text
    assert "https://imslp.org/wiki/Ave_verum_corpus" in resp.text
    payload = _json_ld(resp.text)
    composition = next(node for node in payload["@graph"] if node["@type"] == "MusicComposition")
    assert composition["description"] == "Motete eucarístico para coro y orquesta."
    assert composition["genre"] == ["Música Sacra / Himnología"]
    assert composition["musicalKey"] == "D mayor"
    assert composition["sameAs"] == work["source_url"]


def test_obra_sin_compositor_ni_recursos_genera_html_valido() -> None:
    lonely = {
        "work_id": "index-9",
        "title": "Anónimo",
        "composer": None,
        "composer_id": None,
        "catalogue": None,
        "year": None,
        "instrumentation": None,
        "representations": [],
    }
    client = _client(_FakeApi(work=lonely, works={"items": [], "total": 0}))
    resp = client.get("/obras/index-9/anonimo")
    assert resp.status_code == 200
    assert "<h1>Anónimo</h1>" in resp.text
    assert "compositor desconocido" in resp.text
    assert "Todavía no hay recursos" in resp.text
    assert 'href="/composers/' not in resp.text


def test_titulos_unicode_y_acentos_no_rompen_el_html() -> None:
    unicode_work = dict(_WORK)
    unicode_work["title"] = "Cántico de la Résurrection — Œuvre"
    unicode_work["composer"] = "José Pérez"
    client = _client(_FakeApi(work=unicode_work))
    resp = client.get("/obras/index-7", follow_redirects=False)
    assert resp.status_code == 301
    assert resp.headers["location"] == "/obras/index-7/cantico-de-la-resurrection-oeuvre"
    page = client.get(resp.headers["location"]).text
    assert "Cántico de la Résurrection — Œuvre" in page
    assert "José Pérez" in page


def test_compositor_sin_slug_redirige_al_canonico(client: TestClient) -> None:
    resp = client.get("/composers/person-1", follow_redirects=False)
    assert resp.status_code == 301
    assert resp.headers["location"] == "/composers/person-1/wolfgang-amadeus-mozart"


def test_pagina_de_compositor_lista_obras_y_json_ld(client: TestClient) -> None:
    resp = client.get("/composers/person-1/wolfgang-amadeus-mozart")
    assert resp.status_code == 200
    assert "<h1>Wolfgang Amadeus Mozart</h1>" in resp.text
    assert 'href="/obras/index-7/ave-verum-corpus"' in resp.text
    assert 'href="/obras/index-8/requiem"' in resp.text
    assert f'<link rel="canonical" href="{_BASE}/composers/person-1/wolfgang-amadeus-mozart" />' in resp.text
    # Ficha con contenido único (biografía) y sin CTA a la app.
    assert "Sobre Wolfgang Amadeus Mozart" in resp.text
    assert "Obras disponibles" in resp.text
    assert "Ver en la app" not in resp.text
    payload = _json_ld(resp.text)
    graph = payload["@graph"]
    person = next(node for node in graph if node["@type"] == "Person")
    assert person["name"] == "Wolfgang Amadeus Mozart"
    assert person["birthDate"] == "1756"
    assert person["deathDate"] == "1791"


def test_compositor_desconocido_404_html(client: TestClient) -> None:
    resp = client.get("/composers/nadie/quien-sea")
    assert resp.status_code == 404
    assert "No encontrado" in resp.text


def test_legacy_url_sirve_la_instantanea_antigua_si_no_hay_equivalente() -> None:
    api = _FakeApi()
    api._legacy = {
        "work_id": "index-808784",
        "title": "Álfasöngur",
        "composer": "Sigfús Einarsson",
        "composer_id": "person-old",
        "catalogue": "IS 15",
        "year": None,
        "instrumentation": None,
        "representations": [],
    }
    client = _client(api)
    resp = client.get("/obras/index-808784/alfasongur")
    assert resp.status_code == 200
    assert "Álfasöngur" in resp.text
    assert 'rel="canonical" href="https://app.openmusicrepository.com/obras/index-808784/alfasongur"' in resp.text


def test_legacy_url_se_301_al_actual_cuando_hay_mapa_inequivoco() -> None:
    api = _FakeApi()
    api._legacy = {
        "work_id": "index-742973",
        "title": "Probitate eminentem triumphali",
        "composer": "Petrus Wilhelmi de Grudencz",
        "composer_id": "person-old",
        "catalogue": None,
        "year": None,
        "instrumentation": None,
        "representations": [],
    }
    api._legacy_target = "index-7"
    client = _client(api)
    resp = client.get("/obras/index-742973/probitate-eminentem-triumphali", follow_redirects=False)
    assert resp.status_code == 301
    assert resp.headers["location"] == "/obras/index-7/ave-verum-corpus"


def test_id_antiguo_con_colision_de_id_usa_el_mapa_y_301() -> None:
    api = _FakeApi()
    api._collision = {
        **_WORK,
        "work_id": "index-370068",
        "title": "Poetiske Klaverstykker",
        "composer": "Niels Gade",
    }
    api._alias_target = "index-7"
    client = _client(api)
    resp = client.get(
        "/obras/index-370068/i-shall-be-no-stranger-there", follow_redirects=False
    )
    assert resp.status_code == 301
    assert resp.headers["location"] == "/obras/index-7/ave-verum-corpus"
    assert client.get("/obras/index-370068/poetiske-klaverstykker").status_code == 200


def test_id_antiguo_ausente_usa_el_mapa_y_301() -> None:
    api = _FakeApi()
    api._alias_target = "index-7"
    client = _client(api)
    resp = client.get("/obras/index-500000/viejo-slug", follow_redirects=False)
    assert resp.status_code == 301
    assert resp.headers["location"] == "/obras/index-7/ave-verum-corpus"
