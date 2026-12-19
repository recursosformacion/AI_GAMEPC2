"""Tests de integración OMR → circuito único de Contributions (sin tocar producción)."""

from __future__ import annotations

from types import SimpleNamespace
from typing import TYPE_CHECKING, Any

from fastapi import FastAPI
from fastapi.testclient import TestClient

from src.osap.api.http import omr as omr_http
from src.osap.api.http.context import HttpContext
from src.osap.api.platform.contributions import ContributionsMixin
from src.osap.infrastructure.auth.token_authenticator import StaticTokenAuthenticator
from src.osap.infrastructure.state.op_store import _MemoryStore
from src.osap.infrastructure.storage.contribution_uploads import StorageContributionError

if TYPE_CHECKING:
    import pytest


class _FakeStorage:
    def __init__(self) -> None:
        self.uploads: list[tuple[str, bytes]] = []
        self.fail_next_pdf = False
        self.materialized_file_ids: list[int] = []

    def work_exists(self, work_id: str) -> bool:
        return work_id == "42"

    def upload_file(self, *, name: str, mime_type: str | None, data: bytes) -> dict[str, int]:
        if self.fail_next_pdf and name.lower().endswith(".pdf"):
            self.fail_next_pdf = False
            raise StorageContributionError("transient storage error on pdf")
        self.uploads.append((name, data))
        return {"id": 100 + len(self.uploads)}

    def create_work(self, **_kw: Any) -> int:
        return 9001

    def create_representation(self, **_kw: Any) -> int:
        return 8001

    def create_resource(self, **kw: Any) -> dict[str, int]:
        self.materialized_file_ids.append(int(kw["file_id"]))
        return {"id": 7000 + len(self.materialized_file_ids)}


def _build_omr_test_app(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Any
) -> tuple[TestClient, _FakeStorage, Any, _MemoryStore]:
    store = _MemoryStore()
    storage = _FakeStorage()
    auth = StaticTokenAuthenticator("tok-u1", "u-1", roles=("user",))

    class _FakeApi(ContributionsMixin):
        def __init__(self) -> None:
            self._store = store
            self._container = SimpleNamespace(
                authenticator=lambda: auth,
                storage_contributions=lambda: storage,
            )

        def current_user(self, authorization: str | None) -> Any:
            return self._container.authenticator().resolve(authorization)

    api = _FakeApi()
    ctx = HttpContext(api=api, container=api._container)  # type: ignore[arg-type]

    from src.osap.infrastructure.omr_jobs_store import OmrJobsStore

    omr_store = OmrJobsStore(db_path=tmp_path / "omr_jobs.db")
    monkeypatch.setattr(omr_http, "OmrJobsStore", lambda: omr_store)

    app = FastAPI()
    app.include_router(omr_http.build_omr_router(ctx))
    return TestClient(app), storage, omr_store, store


def test_omr_contribute_requires_login(monkeypatch: pytest.MonkeyPatch, tmp_path: Any) -> None:
    client, _storage, omr_store, _store = _build_omr_test_app(monkeypatch, tmp_path)
    omr_store.create_job(job_id="j1", user_id="u-1", source_kind="user_upload", filename="obra.pdf", pages_spec=None)
    omr_store.update_job("j1", status="ready")

    resp = client.post(
        "/api/v1/omr/jobs/j1/contribute",
        data={"rights_declaration": "public_domain", "target_work_id": "42"},
    )
    assert resp.status_code == 401


def test_omr_contribute_rejects_running_job_and_accepts_ready(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Any
) -> None:
    client, storage, omr_store, _store = _build_omr_test_app(monkeypatch, tmp_path)
    omr_store.create_job(
        job_id="j2", user_id="u-1", source_kind="user_upload", filename="ave_maria.pdf", pages_spec=None
    )
    omr_store.update_job("j2", status="running")

    resp_running = client.post(
        "/api/v1/omr/jobs/j2/contribute",
        headers={"Authorization": "Bearer tok-u1"},
        data={"rights_declaration": "public_domain", "target_work_id": "42"},
    )
    assert resp_running.status_code == 409

    omr_store.update_job("j2", status="ready")

    class _Resp:
        def __init__(self, status_code: int, content: bytes) -> None:
            self.status_code = status_code
            self.content = content

    def _fake_get(url: str, **_kw: Any) -> _Resp:
        if url.endswith("/musicxml"):
            return _Resp(200, b"<score-partwise/>")
        if url.endswith("/pdf"):
            return _Resp(200, b"%PDF-1.4 original")
        return _Resp(404, b"")

    monkeypatch.setattr(omr_http.requests, "get", _fake_get)

    resp = client.post(
        "/api/v1/omr/jobs/j2/contribute",
        headers={"Authorization": "Bearer tok-u1"},
        data={
            "rights_declaration": "public_domain",
            "resource_kind": "transcription",
            "target_work_id": "42",
            "include_pdf": "true",
            "pdf_rights_confirmed": "true",
        },
    )
    assert resp.status_code == 200, resp.text
    body = resp.json()["data"]
    assert body["operation"] == "add_resource"
    assert body["target_kind"] == "work"
    assert body["target_id"] == "42"
    assert body["status"] == "submitted"
    assert len(body["artifacts"]) == 2
    assert len(storage.uploads) == 2

    # Segundo envío idempotente
    resp2 = client.post(
        "/api/v1/omr/jobs/j2/contribute",
        headers={"Authorization": "Bearer tok-u1"},
        data={
            "rights_declaration": "public_domain",
            "resource_kind": "transcription",
            "target_work_id": "42",
            "include_pdf": "true",
            "pdf_rights_confirmed": "true",
        },
    )
    assert resp2.status_code == 200
    assert resp2.json()["data"]["id"] == body["id"]
    assert len(storage.uploads) == 2


def test_omr_contribute_validates_pdf_rights_and_availability(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Any
) -> None:
    client, _storage, omr_store, _store = _build_omr_test_app(monkeypatch, tmp_path)
    omr_store.create_job(job_id="j_pdf", user_id="u-1", source_kind="user_upload", filename="x.pdf", pages_spec=None)
    omr_store.update_job("j_pdf", status="ready")

    # 1. include_pdf sin pdf_rights_confirmed -> 422
    r1 = client.post(
        "/api/v1/omr/jobs/j_pdf/contribute",
        headers={"Authorization": "Bearer tok-u1"},
        data={
            "rights_declaration": "public_domain",
            "target_work_id": "42",
            "include_pdf": "true",
            "pdf_rights_confirmed": "false",
        },
    )
    assert r1.status_code == 422
    assert r1.json()["error"]["code"] == "PDF_AUTHORIZATION_REQUIRED"

    # 2. include_pdf confirmado pero el PDF no existe en osap-omr -> 409 (no se omite en silencio)
    class _Resp:
        def __init__(self, status_code: int, content: bytes) -> None:
            self.status_code = status_code
            self.content = content

    monkeypatch.setattr(
        omr_http.requests,
        "get",
        lambda url, **_kw: _Resp(200, b"<score-partwise/>") if url.endswith("/musicxml") else _Resp(404, b""),
    )
    r2 = client.post(
        "/api/v1/omr/jobs/j_pdf/contribute",
        headers={"Authorization": "Bearer tok-u1"},
        data={
            "rights_declaration": "public_domain",
            "target_work_id": "42",
            "include_pdf": "true",
            "pdf_rights_confirmed": "true",
        },
    )
    assert r2.status_code == 409
    assert r2.json()["error"]["code"] == "PDF_NOT_AVAILABLE"


def test_omr_contribute_validates_edited_musicxml(monkeypatch: pytest.MonkeyPatch, tmp_path: Any) -> None:
    client, storage, omr_store, _store = _build_omr_test_app(monkeypatch, tmp_path)
    omr_store.create_job(job_id="j_edit", user_id="u-1", source_kind="user_upload", filename="x.pdf", pages_spec=None)
    omr_store.update_job("j_edit", status="ready")

    r_bad = client.post(
        "/api/v1/omr/jobs/j_edit/contribute",
        headers={"Authorization": "Bearer tok-u1"},
        data={"rights_declaration": "public_domain", "target_work_id": "42"},
        files={"edited_musicxml": ("corrupto.musicxml", b"esto no es xml", "application/xml")},
    )
    assert r_bad.status_code == 422
    assert r_bad.json()["error"]["code"] == "INVALID_MUSICXML"
    assert len(storage.uploads) == 0

    # XML sintácticamente válido pero partitura vacía (sin compases ni notas) -> 422
    r_empty = client.post(
        "/api/v1/omr/jobs/j_edit/contribute",
        headers={"Authorization": "Bearer tok-u1"},
        data={"rights_declaration": "public_domain", "target_work_id": "42"},
        files={
            "edited_musicxml": (
                "vacio.musicxml",
                b"<score-partwise><part id='P1'/></score-partwise>",
                "application/xml",
            )
        },
    )
    assert r_empty.status_code == 422
    assert r_empty.json()["error"]["code"] == "INVALID_MUSICXML"
    assert len(storage.uploads) == 0

    valid_xml = (
        b"<score-partwise><part id='P1'><measure number='1'>"
        b"<note><pitch><step>C</step><octave>4</octave></pitch><duration>4</duration></note>"
        b"</measure></part></score-partwise>"
    )
    r_ok = client.post(
        "/api/v1/omr/jobs/j_edit/contribute",
        headers={"Authorization": "Bearer tok-u1"},
        data={"rights_declaration": "public_domain", "target_work_id": "42"},
        files={"edited_musicxml": ("editado.musicxml", valid_xml, "application/xml")},
    )
    assert r_ok.status_code == 200, r_ok.text
    assert r_ok.json()["data"]["status"] == "submitted"
    assert len(storage.uploads) == 1


def test_omr_contribute_partial_pdf_failure_retry_and_changes_requested(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Any
) -> None:
    client, storage, omr_store, store = _build_omr_test_app(monkeypatch, tmp_path)
    omr_store.create_job(
        job_id="j_retry", user_id="u-1", source_kind="user_upload", filename="nadales.pdf", pages_spec=None
    )
    omr_store.update_job("j_retry", status="ready")

    class _Resp:
        def __init__(self, status_code: int, content: bytes) -> None:
            self.status_code = status_code
            self.content = content

    monkeypatch.setattr(
        omr_http.requests,
        "get",
        lambda url, **_kw: _Resp(200, b"<score-partwise/>")
        if url.endswith("/musicxml")
        else _Resp(200, b"%PDF-1.4 score"),
    )

    # 1. Falla la subida del PDF tras haber subido el MusicXML
    storage.fail_next_pdf = True
    r_fail = client.post(
        "/api/v1/omr/jobs/j_retry/contribute",
        headers={"Authorization": "Bearer tok-u1"},
        data={
            "rights_declaration": "authorized_by_holder",
            "resource_kind": "arrangement",
            "title": "Nadales Catalanes",
            "composer_name": "Salvador Brotons",
            "include_pdf": "true",
            "pdf_rights_confirmed": "true",
        },
    )
    assert r_fail.status_code == 502
    assert len(storage.uploads) == 1  # Solo subió el MusicXML

    # 2. Reintento del usuario: NO duplica MusicXML (SHA-256), sube el PDF y completa submit()
    r_ok = client.post(
        "/api/v1/omr/jobs/j_retry/contribute",
        headers={"Authorization": "Bearer tok-u1"},
        data={
            "rights_declaration": "authorized_by_holder",
            "resource_kind": "arrangement",
            "title": "Nadales Catalanes",
            "composer_name": "Salvador Brotons",
            "include_pdf": "true",
            "pdf_rights_confirmed": "true",
        },
    )
    assert r_ok.status_code == 200, r_ok.text
    cid = r_ok.json()["data"]["id"]
    assert r_ok.json()["data"]["status"] == "submitted"
    assert len(r_ok.json()["data"]["artifacts"]) == 2
    assert len(storage.uploads) == 2

    # 3. Admin pasa a in_review y pide cambios (changes_requested)
    from src.osap.application.contributions import ContributionService

    svc = ContributionService(store)
    svc.review(contribution_id=cid, action="in_review", reviewer="admin-1", note="")
    svc.review(contribution_id=cid, action="request_changes", reviewer="admin-1", note="Corregir compás 8")

    # 4. Usuario sube MusicXML corregido, desmarca PDF y actualiza derechos -> sustituye artefactos activos
    v2_xml = (
        b"<score-partwise><part id='P1'><measure number='1'>"
        b"<note><pitch><step>G</step><octave>4</octave></pitch><duration>4</duration></note>"
        b"</measure></part></score-partwise>"
    )
    r_resub = client.post(
        "/api/v1/omr/jobs/j_retry/contribute",
        headers={"Authorization": "Bearer tok-u1"},
        data={
            "rights_declaration": "public_domain",
            "resource_kind": "arrangement",
            "title": "Nadales Catalanes",
            "composer_name": "Pau Casals",
            "include_pdf": "false",
        },
        files={"edited_musicxml": ("nadales_v2.musicxml", v2_xml, "application/xml")},
    )
    assert r_resub.status_code == 200, r_resub.text
    resub_data = r_resub.json()["data"]
    assert resub_data["id"] == cid
    assert resub_data["status"] == "submitted"
    assert resub_data["rights_declaration"] == "public_domain"
    # Solo queda el fichero definitivo autorizado (file_id=103); ni v1 (101) ni PDF (102) siguen activos
    assert len(resub_data["artifacts"]) == 1
    final_file_id = resub_data["artifacts"][0]["file_id"]
    assert final_file_id == 103
    # La relación de compositor se actualizó a Pau Casals (sin arrastrar Salvador Brotons)
    composer_names = [
        r["person_name"] for r in resub_data["relations"] if r["relation_code"] == "composer"
    ]
    assert composer_names == ["Pau Casals"]
    # El histórico append-only conserva sustitución de artefactos, payload y relaciones
    ev_types = [e["event_type"] for e in store.list_contribution_events(cid)]
    assert "artifacts_replaced" in ev_types
    assert "revision_updated" in ev_types
    assert "relations_replaced" in ev_types

    # 5. Admin pasa a in_review y acepta -> solo se materializa el MusicXML v2 (103), nunca v1 ni PDF
    svc.review(contribution_id=cid, action="in_review", reviewer="admin-1", note="")
    row_ready = store.get_contribution(cid)
    assert row_ready is not None
    # Ejecutar adaptador de materialización directamente sobre el mismo store/storage
    api_for_mat = SimpleNamespace(
        _store=store,
        _container=SimpleNamespace(storage_contributions=lambda: storage),
        _load_payload=ContributionsMixin._load_payload,
    )
    import types as _types

    for fn_name in ("_contribution_service", "_materialize", "_ensure_representation", "_create_resources"):
        setattr(api_for_mat, fn_name, _types.MethodType(getattr(ContributionsMixin, fn_name), api_for_mat))
    api_for_mat._materialize(cid, row_ready, "admin-1")
    assert storage.materialized_file_ids == [103]
