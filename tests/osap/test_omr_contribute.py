"""Tests de integración OMR → circuito único de Contributions (sin tocar producción)."""

from __future__ import annotations

from types import SimpleNamespace
from typing import TYPE_CHECKING, Any

if TYPE_CHECKING:
    import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from src.osap.api.http import omr as omr_http
from src.osap.api.http.context import HttpContext
from src.osap.api.platform.contributions import ContributionsMixin
from src.osap.infrastructure.auth.token_authenticator import StaticTokenAuthenticator
from src.osap.infrastructure.state.op_store import _MemoryStore


class _FakeStorage:
    def __init__(self) -> None:
        self.uploads: list[tuple[str, bytes]] = []

    def work_exists(self, work_id: str) -> bool:
        return work_id == "42"

    def upload_file(self, *, name: str, mime_type: str | None, data: bytes) -> dict[str, int]:
        self.uploads.append((name, data))
        return {"id": 100 + len(self.uploads)}


def _build_omr_test_app(monkeypatch: pytest.MonkeyPatch, tmp_path: Any) -> tuple[TestClient, _FakeStorage, Any]:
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

    # Usar SQLite temporal para OmrJobsStore
    from src.osap.infrastructure.omr_jobs_store import OmrJobsStore

    omr_store = OmrJobsStore(db_path=tmp_path / "omr_jobs.db")
    monkeypatch.setattr(omr_http, "OmrJobsStore", lambda: omr_store)

    app = FastAPI()
    app.include_router(omr_http.build_omr_router(ctx))
    return TestClient(app), storage, omr_store


def test_omr_contribute_requires_login(monkeypatch: pytest.MonkeyPatch, tmp_path: Any) -> None:
    client, _storage, omr_store = _build_omr_test_app(monkeypatch, tmp_path)
    omr_store.create_job(job_id="j1", user_id="u-1", source_kind="user_upload", filename="obra.pdf", pages_spec=None)
    omr_store.update_job("j1", status="done")

    resp = client.post(
        "/api/v1/omr/jobs/j1/contribute",
        data={"rights_declaration": "public_domain", "target_work_id": "42"},
    )
    assert resp.status_code == 401


def test_omr_contribute_bundles_musicxml_and_pdf_and_is_idempotent(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Any
) -> None:
    client, storage, omr_store = _build_omr_test_app(monkeypatch, tmp_path)
    omr_store.create_job(
        job_id="j2", user_id="u-1", source_kind="user_upload", filename="ave_maria.pdf", pages_spec=None
    )
    omr_store.update_job("j2", status="done")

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

    # Segundo envío del mismo job es idempotente: no crea otra aportación ni sube otra vez
    resp2 = client.post(
        "/api/v1/omr/jobs/j2/contribute",
        headers={"Authorization": "Bearer tok-u1"},
        data={
            "rights_declaration": "public_domain",
            "resource_kind": "transcription",
            "target_work_id": "42",
            "include_pdf": "true",
        },
    )
    assert resp2.status_code == 200
    assert resp2.json()["data"]["id"] == body["id"]
    assert len(storage.uploads) == 2


def test_omr_contribute_create_work_with_composer_relation(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Any
) -> None:
    client, storage, omr_store = _build_omr_test_app(monkeypatch, tmp_path)
    omr_store.create_job(job_id="j3", user_id="u-1", source_kind="user_upload", filename="nadales.pdf", pages_spec=None)
    omr_store.update_job("j3", status="done")

    class _Resp:
        status_code = 200
        content = b"<score-partwise/>"

    monkeypatch.setattr(omr_http.requests, "get", lambda *_a, **_kw: _Resp())

    resp = client.post(
        "/api/v1/omr/jobs/j3/contribute",
        headers={"Authorization": "Bearer tok-u1"},
        data={
            "rights_declaration": "authorized_by_holder",
            "resource_kind": "arrangement",
            "title": "Nadales Catalanes",
            "composer_name": "Salvador Brotons",
            "include_pdf": "false",
        },
    )
    assert resp.status_code == 200, resp.text
    body = resp.json()["data"]
    assert body["operation"] == "create_work"
    assert body["status"] == "submitted"
    assert len(body["artifacts"]) == 1
    assert len(storage.uploads) == 1
    rel_codes = {(r["relation_kind"], r["relation_code"]) for r in body["relations"]}
    assert ("contribution", "aportante") in rel_codes
    assert ("musical", "composer") in rel_codes
