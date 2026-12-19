"""Tests del circuito de aportaciones (contributions): add_resource, ciclo de vida y revisión."""

from __future__ import annotations

import io
import urllib.error
from typing import Any

import pytest
from fastapi.testclient import TestClient

from src.osap.api.contracts import ContributionArtifactRead, ContributionRead
from src.osap.application.contributions import ContributionError, ContributionService
from src.osap.domain.votes import ForbiddenError, UnauthenticatedError
from src.osap.infrastructure.auth.service_token_provider import StaticServiceTokenProvider
from src.osap.infrastructure.state.op_store import _MemoryStore
from src.osap.infrastructure.storage import contribution_uploads as cu
from src.osap.infrastructure.storage.contribution_uploads import (
    StorageContributionClient,
    StorageContributionError,
)


def _service() -> ContributionService:
    return ContributionService(_MemoryStore())


def _store_service() -> tuple[ContributionService, _MemoryStore]:
    store = _MemoryStore()
    return ContributionService(store), store


def _create(service: ContributionService, *, actor: str = "u-1", target_id: str = "rep-1", relations=None):
    return service.create(
        actor_user_id=actor,
        operation="add_resource",
        target_kind="representation",
        target_id=target_id,
        declared_source=None,
        relations=relations or [],
        representation_exists=lambda rid: rid == "rep-1",
        payload={"rights_declaration": "public_domain"},
    )


class TestContributionService:
    def test_crear_add_resource(self) -> None:
        service, store = _store_service()
        row = _create(service)
        assert row["operation"] == "add_resource"
        assert row["target_kind"] == "representation"
        assert row["target_id"] == "rep-1"
        assert row["status"] == "draft"
        events = store.list_contribution_events(int(str(row["id"])))
        assert [e["event_type"] for e in events] == ["created"]

    def test_representacion_inexistente_404(self) -> None:
        service = _service()
        with pytest.raises(ContributionError) as exc:
            _create(service, target_id="nope")
        assert exc.value.status == 404
        assert exc.value.code == "REPRESENTATION_NOT_FOUND"

    def test_operacion_no_soportada_422(self) -> None:
        service = _service()
        with pytest.raises(ContributionError) as exc:
            service.create(
                actor_user_id="u-1",
                operation="delete_work",
                target_kind="work",
                target_id="w-1",
                declared_source=None,
                relations=[],
                representation_exists=lambda _r: True,
            )
        assert exc.value.code == "UNSUPPORTED_OPERATION"

    def test_create_work_exige_payload_y_sin_target(self) -> None:
        service = _service()
        with pytest.raises(ContributionError) as exc:
            service.create(
                actor_user_id="u-1", operation="create_work", target_kind="work",
                target_id=None, declared_source=None, relations=[],
                representation_exists=lambda _r: True, payload={"title": "T"},
            )
        assert exc.value.code == "PAYLOAD_REQUIRED"
        row = service.create(
            actor_user_id="u-1", operation="create_work", target_kind="work",
            target_id=None, declared_source=None, relations=[],
            representation_exists=lambda _r: True,
            payload={"title": "T", "origin": "user", "type": "edition"},
        )
        assert row["operation"] == "create_work" and row["target_id"] is None

    def test_add_representation_valida_obra_y_target(self) -> None:
        service = _service()
        with pytest.raises(ContributionError) as exc:
            service.create(
                actor_user_id="u-1", operation="add_representation", target_kind="work",
                target_id="999", declared_source=None, relations=[],
                representation_exists=lambda _r: True, work_exists=lambda w: w == "5",
                payload={"origin": "user", "type": "edition"},
            )
        assert exc.value.code == "WORK_NOT_FOUND"
        row = service.create(
            actor_user_id="u-1", operation="add_representation", target_kind="work",
            target_id="5", declared_source=None, relations=[],
            representation_exists=lambda _r: True, work_exists=lambda w: w == "5",
            payload={"origin": "user", "type": "edition"},
        )
        assert row["target_kind"] == "work" and row["target_id"] == "5"

    def test_target_obligatorio(self) -> None:
        service = _service()
        with pytest.raises(ContributionError) as exc:
            _create(service, target_id="")
        assert exc.value.code == "TARGET_REQUIRED"

    def test_relaciones_multiples_y_codigos(self) -> None:
        service, store = _store_service()
        row = _create(
            service,
            relations=[
                {"relation_kind": "musical", "relation_code": "arranger", "person_name": "Juan"},
                {"relation_kind": "musical", "relation_code": "transcriber", "person_name": "Juan"},
                {"relation_kind": "contribution", "relation_code": "propietario_comparte"},
            ],
        )
        rels = store.list_contribution_relations(int(str(row["id"])))
        assert len(rels) == 3
        assert {r["validation_status"] for r in rels} == {"pending"}
        assert {r["materialized"] for r in rels} == {0}

    def test_relacion_aportacion_invalida(self) -> None:
        service = _service()
        with pytest.raises(ContributionError) as exc:
            _create(service, relations=[{"relation_kind": "contribution", "relation_code": "inventado"}])
        assert exc.value.code == "INVALID_RELATION_CODE"

    def test_adjuntar_artifact(self) -> None:
        service, store = _store_service()
        row = _create(service)
        updated = service.attach_artifact(
            actor_user_id="u-1", contribution_id=int(str(row["id"])), file_id=42, kind="score", is_admin=False
        )
        assert int(str(row["id"])) == int(str(updated["id"]))
        assert [a["file_id"] for a in store.list_contribution_artifacts(int(str(row["id"])))] == [42]

    def test_artifact_duplicado_409(self) -> None:
        service = _service()
        row = _create(service)
        cid = int(str(row["id"]))
        service.attach_artifact(actor_user_id="u-1", contribution_id=cid, file_id=42, kind=None, is_admin=False)
        with pytest.raises(ContributionError) as exc:
            service.attach_artifact(actor_user_id="u-1", contribution_id=cid, file_id=42, kind=None, is_admin=False)
        assert exc.value.code == "ARTIFACT_DUPLICATE"

    def test_attachment_ajeno_403(self) -> None:
        service = _service()
        row = _create(service, actor="u-1")
        with pytest.raises(ContributionError) as exc:
            service.attach_artifact(
                actor_user_id="u-2", contribution_id=int(str(row["id"])), file_id=1, kind=None, is_admin=False
            )
        assert exc.value.status == 403

    def test_get_ajena_devuelve_none(self) -> None:
        service = _service()
        row = _create(service, actor="u-1")
        assert service.get(actor_user_id="u-2", contribution_id=int(str(row["id"])), is_admin=False) is None
        assert service.get(actor_user_id="u-1", contribution_id=int(str(row["id"])), is_admin=False) is not None

    def test_submit_requiere_artifact(self) -> None:
        service = _service()
        row = _create(service)
        with pytest.raises(ContributionError) as exc:
            service.submit(actor_user_id="u-1", contribution_id=int(str(row["id"])), is_admin=False)
        assert exc.value.code == "ARTIFACT_REQUIRED"

    def test_submit_ok(self) -> None:
        service = _service()
        row = _create(service)
        cid = int(str(row["id"]))
        service.attach_artifact(actor_user_id="u-1", contribution_id=cid, file_id=7, kind=None, is_admin=False)
        updated = service.submit(actor_user_id="u-1", contribution_id=cid, is_admin=False)
        assert updated["status"] == "submitted"

    def test_transicion_invalida_409(self) -> None:
        service = _service()
        row = _create(service)
        # accept solo vale desde in_review
        with pytest.raises(ContributionError) as exc:
            service.review(contribution_id=int(str(row["id"])), action="accept", reviewer="admin", note="")
        assert exc.value.code == "INVALID_TRANSITION"

    def test_ciclo_completo_accept(self) -> None:
        service, store = _store_service()
        row = _create(service)
        cid = int(str(row["id"]))
        service.attach_artifact(actor_user_id="u-1", contribution_id=cid, file_id=7, kind=None, is_admin=False)
        service.submit(actor_user_id="u-1", contribution_id=cid, is_admin=False)
        in_review = service.review(contribution_id=cid, action="in_review", reviewer="admin", note="")
        assert in_review["status"] == "in_review"
        accepted = service.review(contribution_id=cid, action="accept", reviewer="admin", note="ok")
        assert accepted["status"] == "accepted"
        assert accepted["reviewed_by"] == "admin"
        # accepted NO materializa nada
        assert all(r["materialized"] == 0 for r in store.list_contribution_relations(cid))

    def test_rechazo(self) -> None:
        service = _service()
        row = _create(service)
        cid = int(str(row["id"]))
        service.attach_artifact(actor_user_id="u-1", contribution_id=cid, file_id=7, kind=None, is_admin=False)
        service.submit(actor_user_id="u-1", contribution_id=cid, is_admin=False)
        service.review(contribution_id=cid, action="in_review", reviewer="admin", note="")
        rejected = service.review(contribution_id=cid, action="reject", reviewer="admin", note="no")
        assert rejected["status"] == "rejected"

    def test_retirada(self) -> None:
        service, store = _store_service()
        row = _create(service)
        withdrawn = service.withdraw(actor_user_id="u-1", contribution_id=int(str(row["id"])), is_admin=False)
        assert withdrawn["status"] == "withdrawn"
        assert store.get_contribution(int(str(row["id"])))["status"] == "withdrawn"

    def test_independencia_estado_relacion(self) -> None:
        service, store = _store_service()
        row = _create(service, relations=[{"relation_kind": "musical", "relation_code": "arranger"}])
        cid = int(str(row["id"]))
        rel_id = int(str(store.list_contribution_relations(cid)[0]["id"]))
        service.attach_artifact(actor_user_id="u-1", contribution_id=cid, file_id=7, kind=None, is_admin=False)
        service.submit(actor_user_id="u-1", contribution_id=cid, is_admin=False)
        service.review(contribution_id=cid, action="in_review", reviewer="admin", note="")
        accepted = service.review(contribution_id=cid, action="accept", reviewer="admin", note="")
        assert accepted["status"] == "accepted"
        # La relación sigue pendiente tras aceptar la aportación.
        assert store.list_contribution_relations(cid)[0]["validation_status"] == "pending"
        # Y se valida por separado.
        service.review_relation(contribution_id=cid, relation_id=rel_id, action="reject", reviewer="admin", note="no")
        assert store.list_contribution_relations(cid)[0]["validation_status"] == "rejected"

    def test_eventos_append_only(self) -> None:
        service, store = _store_service()
        row = _create(service)
        cid = int(str(row["id"]))
        service.attach_artifact(actor_user_id="u-1", contribution_id=cid, file_id=7, kind=None, is_admin=False)
        service.submit(actor_user_id="u-1", contribution_id=cid, is_admin=False)
        events = [e["event_type"] for e in store.list_contribution_events(cid)]
        assert events == ["created", "artifact_added", "submitted"]

    def test_listado_mio_y_paginacion(self) -> None:
        service = _service()
        for _ in range(3):
            _create(service, actor="u-1")
        rows, total = service.list_mine(actor_user_id="u-1", limit=2, offset=0)
        assert total == 3 and len(rows) == 2


    def test_record_materialization_event(self) -> None:
        service, store = _store_service()
        row = _create(service)
        cid = int(str(row["id"]))
        service.record_materialization(
            contribution_id=cid, file_id=7, resource_id=99, work_id=5, actor="admin"
        )
        events = [e["event_type"] for e in store.list_contribution_events(cid)]
        assert events == ["created", "materialized"]
        assert service.materialized_file_ids(cid) == {7}


class TestContributionEndpoints:
    def test_crear_requiere_login_401(self, monkeypatch: pytest.MonkeyPatch) -> None:
        from src.osap.api import platform_app
        from src.osap.api.platform import PlatformApi

        def fake(self: Any, *a: Any, **kw: Any) -> Any:
            raise UnauthenticatedError("login required")

        monkeypatch.setattr(PlatformApi, "create_contribution", fake)
        with TestClient(platform_app.create_platform_app()) as client:
            resp = client.post(
                "/api/v1/contributions",
                json={"operation": "add_resource", "target_kind": "representation", "target_id": "rep-1"},
            )
        assert resp.status_code == 401

    def test_crear_ok(self, monkeypatch: pytest.MonkeyPatch) -> None:
        from src.osap.api import platform_app
        from src.osap.api.platform import PlatformApi

        def fake(self: Any, *a: Any, **kw: Any) -> ContributionRead:
            return ContributionRead(
                id=1, actor_user_id="u-1", operation="add_resource", target_kind="representation",
                target_id="rep-1", declared_source=None, status="draft",
                reviewed_by=None, reviewed_at=None, review_note=None,
                created_at="t", updated_at="t", relations=[], artifacts=[],
            )

        monkeypatch.setattr(PlatformApi, "create_contribution", fake)
        with TestClient(platform_app.create_platform_app()) as client:
            resp = client.post(
                "/api/v1/contributions",
                json={"operation": "add_resource", "target_kind": "representation", "target_id": "rep-1"},
            )
        assert resp.status_code == 200
        assert resp.json()["data"]["status"] == "draft"

    def test_crear_validacion_422(self, monkeypatch: pytest.MonkeyPatch) -> None:
        from src.osap.api import platform_app
        from src.osap.api.platform import PlatformApi

        def fake(self: Any, *a: Any, **kw: Any) -> Any:
            raise ContributionError(422, "TARGET_REQUIRED", "target_id es obligatorio")

        monkeypatch.setattr(PlatformApi, "create_contribution", fake)
        with TestClient(platform_app.create_platform_app()) as client:
            resp = client.post(
                "/api/v1/contributions",
                json={"operation": "add_resource", "target_kind": "representation"},
            )
        assert resp.status_code == 422
        assert resp.json()["error"]["code"] == "TARGET_REQUIRED"

    def test_admin_lista_requiere_admin_403(self, monkeypatch: pytest.MonkeyPatch) -> None:
        from src.osap.api import platform_app
        from src.osap.api.platform import PlatformApi

        def fake(self: Any, *a: Any, **kw: Any) -> Any:
            raise ForbiddenError("admin")

        monkeypatch.setattr(PlatformApi, "list_contributions_admin", fake)
        with TestClient(platform_app.create_platform_app()) as client:
            resp = client.get("/api/v1/admin/contributions")
        assert resp.status_code == 403


class _Resp:
    def __init__(self, status: int, payload: bytes) -> None:
        self.status = status
        self._payload = payload

    def read(self) -> bytes:
        return self._payload

    def __enter__(self) -> _Resp:
        return self

    def __exit__(self, *a: Any) -> bool:
        return False


class TestStorageContributionClient:
    def test_representation_work_id(self, monkeypatch: pytest.MonkeyPatch) -> None:
        seen: dict[str, Any] = {}

        def fake_urlopen(req: Any, timeout: int | None = None) -> _Resp:
            seen["url"] = req.full_url
            seen["auth"] = req.get_header("Authorization")
            return _Resp(200, b'{"works_id": 123, "representation_id": 9}')

        monkeypatch.setattr(cu.urllib.request, "urlopen", fake_urlopen)
        client = StorageContributionClient(
            base_url="http://storage",
            admin_token_provider=StaticServiceTokenProvider("adm"),
            write_token_provider=StaticServiceTokenProvider("wr"),
        )
        assert client.representation_work_id("9") == 123
        assert str(seen["url"]).endswith("/api/admin/representations/9")
        assert seen["auth"] == "Bearer adm"

    def test_representation_missing_returns_none(self, monkeypatch: pytest.MonkeyPatch) -> None:
        def fake_urlopen(req: Any, timeout: int | None = None) -> _Resp:
            raise urllib.error.HTTPError(req.full_url, 404, "nf", {}, io.BytesIO(b"{}"))

        monkeypatch.setattr(cu.urllib.request, "urlopen", fake_urlopen)
        client = StorageContributionClient(
            base_url="http://storage", admin_token_provider=StaticServiceTokenProvider("adm")
        )
        assert client.representation_work_id("9") is None

    def test_upload_forwards_bytes_and_parses(self, monkeypatch: pytest.MonkeyPatch) -> None:
        seen: dict[str, Any] = {}

        def fake_urlopen(req: Any, timeout: int | None = None) -> _Resp:
            seen["url"] = req.full_url
            seen["data"] = req.data
            seen["auth"] = req.get_header("Authorization")
            return _Resp(201, b'{"id": 55, "sha256": "abc"}')

        monkeypatch.setattr(cu.urllib.request, "urlopen", fake_urlopen)
        client = StorageContributionClient(
            base_url="http://storage", write_token_provider=StaticServiceTokenProvider("wr")
        )
        doc = client.upload_file(name="a.musicxml", mime_type="application/xml", data=b"<score/>")
        assert doc["id"] == 55
        assert seen["data"] == b"<score/>"
        assert "/api/v1/files/upload?" in str(seen["url"])
        assert seen["auth"] == "Bearer wr"

    def test_upload_error_raises(self, monkeypatch: pytest.MonkeyPatch) -> None:
        def fake_urlopen(req: Any, timeout: int | None = None) -> _Resp:
            raise urllib.error.HTTPError(req.full_url, 502, "bad", {}, io.BytesIO(b"{}"))

        monkeypatch.setattr(cu.urllib.request, "urlopen", fake_urlopen)
        client = StorageContributionClient(
            base_url="http://storage", write_token_provider=StaticServiceTokenProvider("wr")
        )
        with pytest.raises(StorageContributionError):
            client.upload_file(name="a", mime_type=None, data=b"x")


    def test_create_resource_posts_payload(self, monkeypatch: pytest.MonkeyPatch) -> None:
        seen: dict[str, Any] = {}

        def fake_urlopen(req: Any, timeout: int | None = None) -> _Resp:
            seen["url"] = req.full_url
            seen["data"] = req.data
            seen["auth"] = req.get_header("Authorization")
            return _Resp(201, b'{"id": 77, "work_id": 321}')

        monkeypatch.setattr(cu.urllib.request, "urlopen", fake_urlopen)
        client = StorageContributionClient(
            base_url="http://storage", admin_token_provider=StaticServiceTokenProvider("adm")
        )
        doc = client.create_resource(
            work_id=321, representation_id=9, resource_type="MusicXML", name="a", status="stored", file_id=55
        )
        assert doc["id"] == 77
        assert str(seen["url"]).endswith("/api/admin/resources")
        assert seen["auth"] == "Bearer adm"
        assert b'"file_id": 55' in seen["data"]
        assert b'"representation_id": 9' in seen["data"]


class TestUploadEndpoint:
    def test_upload_ok(self, monkeypatch: pytest.MonkeyPatch) -> None:
        from src.osap.api import platform_app
        from src.osap.api.platform import PlatformApi

        def fake(
            self: Any, token: Any, contribution_id: int, name: str, mime_type: Any, data: bytes
        ) -> ContributionRead:
            return ContributionRead(
                id=contribution_id, actor_user_id="u-1", operation="add_resource",
                target_kind="representation", target_id="rep-1", declared_source=None, status="draft",
                reviewed_by=None, reviewed_at=None, review_note=None, created_at="t", updated_at="t",
                relations=[], artifacts=[ContributionArtifactRead(id=1, file_id=55, kind=None)],
            )

        monkeypatch.setattr(PlatformApi, "upload_contribution", fake)
        with TestClient(platform_app.create_platform_app()) as client:
            resp = client.post("/api/v1/contributions/1/upload?name=a.musicxml", content=b"<score/>")
        assert resp.status_code == 200
        assert resp.json()["data"]["artifacts"][0]["file_id"] == 55

    def test_upload_storage_error_502(self, monkeypatch: pytest.MonkeyPatch) -> None:
        from src.osap.api import platform_app
        from src.osap.api.platform import PlatformApi

        def fake(self: Any, *a: Any, **kw: Any) -> Any:
            raise ContributionError(502, "STORAGE_UNAVAILABLE", "no")

        monkeypatch.setattr(PlatformApi, "upload_contribution", fake)
        with TestClient(platform_app.create_platform_app()) as client:
            resp = client.post("/api/v1/contributions/1/upload?name=a", content=b"x")
        assert resp.status_code == 502

    def test_upload_empty_422(self) -> None:
        from src.osap.api import platform_app

        with TestClient(platform_app.create_platform_app()) as client:
            resp = client.post("/api/v1/contributions/1/upload?name=a", content=b"")
        assert resp.status_code == 422
        assert resp.json()["error"]["code"] == "EMPTY_UPLOAD"


class TestMaterialize:
    def test_materialize_creates_resource_and_is_idempotent(self) -> None:
        from types import SimpleNamespace

        from src.osap.api.platform.contributions import ContributionsMixin

        store = _MemoryStore()
        service = ContributionService(store)
        row = service.create(
            actor_user_id="u-1",
            operation="add_resource",
            target_kind="representation",
            target_id="9",
            declared_source=None,
            relations=[],
            representation_exists=lambda _r: True,
        )
        cid = int(str(row["id"]))
        service.attach_artifact(
            actor_user_id="u-1", contribution_id=cid, file_id=55, kind="MusicXML", is_admin=False
        )

        class FakeClient:
            def __init__(self) -> None:
                self.created = 0
                self.last: dict[str, Any] = {}

            def representation_work_id(self, representation_id: str) -> int:
                return 321

            def create_resource(self, **kwargs: Any) -> dict[str, int]:
                self.created += 1
                self.last = kwargs
                return {"id": 77}

        client = FakeClient()
        import types as _types

        fake_self = SimpleNamespace(
            _container=SimpleNamespace(storage_contributions=lambda: client),
            _store=store,
            _contribution_service=lambda: service,
            _load_payload=ContributionsMixin._load_payload,
        )
        fake_self._create_resources = _types.MethodType(
            ContributionsMixin._create_resources, fake_self
        )
        fake_self._ensure_representation = _types.MethodType(
            ContributionsMixin._ensure_representation, fake_self
        )
        ContributionsMixin._materialize(fake_self, cid, store.get_contribution(cid), "admin")
        # Idempotente: un segundo intento no vuelve a crear el recurso.
        ContributionsMixin._materialize(fake_self, cid, store.get_contribution(cid), "admin")

        assert client.created == 1
        assert client.last["work_id"] == 321
        assert client.last["representation_id"] == 9
        assert client.last["file_id"] == 55
        assert client.last["status"] == "stored"
        assert client.last["resource_type"] == "MusicXML"
        assert service.materialized_file_ids(cid) == {55}


class TestContributionClosedRules:
    def test_idempotency_key_reintenta_sin_duplicar_y_aisla_por_usuario(self) -> None:
        service, store = _store_service()
        first = service.create(
            actor_user_id="u-1",
            operation="create_work",
            target_kind="work",
            target_id=None,
            declared_source="edicion propia",
            relations=[],
            representation_exists=lambda _r: True,
            payload={"title": "Misa Brevis", "origin": "user", "type": "edition"},
            idempotency_key="batch-001",
        )
        retry = service.create(
            actor_user_id="u-1",
            operation="create_work",
            target_kind="work",
            target_id=None,
            declared_source="edicion propia",
            relations=[],
            representation_exists=lambda _r: True,
            payload={"title": "Misa Brevis", "origin": "user", "type": "edition"},
            idempotency_key="batch-001",
        )
        other_user = service.create(
            actor_user_id="u-2",
            operation="create_work",
            target_kind="work",
            target_id=None,
            declared_source="edicion propia",
            relations=[],
            representation_exists=lambda _r: True,
            payload={"title": "Misa Brevis", "origin": "user", "type": "edition"},
            idempotency_key="batch-001",
        )
        assert retry["id"] == first["id"]
        assert other_user["id"] != first["id"]
        assert len(store._contributions) == 2

    def test_sha256_idempotencia_antes_de_storage_y_reutilizacion_en_otro_destino(self) -> None:
        import types as _types
        from types import SimpleNamespace

        from src.osap.api.platform.contributions import ContributionsMixin

        service, store = _store_service()
        c1 = service.create(
            actor_user_id="u-1",
            operation="add_resource",
            target_kind="representation",
            target_id="rep-1",
            declared_source=None,
            relations=[],
            representation_exists=lambda _r: True,
        )
        c2_same_target = service.create(
            actor_user_id="u-1",
            operation="add_resource",
            target_kind="representation",
            target_id="rep-1",
            declared_source=None,
            relations=[],
            representation_exists=lambda _r: True,
        )
        c3_other_target = service.create(
            actor_user_id="u-1",
            operation="add_resource",
            target_kind="representation",
            target_id="rep-2",
            declared_source=None,
            relations=[],
            representation_exists=lambda _r: True,
        )

        class FakeStorage:
            def __init__(self) -> None:
                self.uploads = 0

            def representation_work_id(self, _rid: str) -> int:
                return 100

            def upload_file(self, **kwargs: Any) -> dict[str, int]:
                self.uploads += 1
                return {"id": 500 + self.uploads}

        storage = FakeStorage()
        fake_self = SimpleNamespace(
            _container=SimpleNamespace(storage_contributions=lambda: storage),
            _store=store,
            _contribution_service=lambda: service,
            _require_user=lambda _t: "u-1",
            _file_format=ContributionsMixin._file_format,
        )
        fake_self._relation_read = _types.MethodType(ContributionsMixin._relation_read, fake_self)
        fake_self._contribution_read = _types.MethodType(
            ContributionsMixin._contribution_read, fake_self
        )

        payload_bytes = b"%PDF-1.4 score-content"
        # 1) Primera subida a c1 -> sube a Storage
        res1 = ContributionsMixin.upload_contribution(
            fake_self, "tok", int(str(c1["id"])), "partitura.pdf", "application/pdf", payload_bytes
        )
        assert storage.uploads == 1
        assert len(res1.artifacts) == 1
        assert res1.artifacts[0].sha256 is not None

        # 2) Reintento técnico del mismo fichero en la misma aportación -> NO llama a Storage
        res1_retry = ContributionsMixin.upload_contribution(
            fake_self, "tok", int(str(c1["id"])), "partitura.pdf", "application/pdf", payload_bytes
        )
        assert storage.uploads == 1
        assert len(res1_retry.artifacts) == 1

        # 3) Mismo fichero del mismo usuario al MISMO destino en otra aportación -> 409 antes de Storage
        with pytest.raises(ContributionError) as exc:
            ContributionsMixin.upload_contribution(
                fake_self,
                "tok",
                int(str(c2_same_target["id"])),
                "partitura.pdf",
                "application/pdf",
                payload_bytes,
            )
        assert exc.value.status == 409
        assert exc.value.code == "DUPLICATE_CONTENT"
        assert storage.uploads == 1

        # 4) Mismo fichero del mismo usuario a OTRO destino -> permitido y sube a Storage
        res3 = ContributionsMixin.upload_contribution(
            fake_self,
            "tok",
            int(str(c3_other_target["id"])),
            "partitura.pdf",
            "application/pdf",
            payload_bytes,
        )
        assert storage.uploads == 2
        assert len(res3.artifacts) == 1

    def test_persona_sin_resolver_separa_estados_y_bloquea_aceptacion_hasta_vincular(self) -> None:
        service, store = _store_service()
        row = _create(
            service,
            relations=[
                {
                    "relation_kind": "musical",
                    "relation_code": "composer",
                    "person_id": None,
                    "person_name": "Juan de la Encina (declarado)",
                }
            ],
        )
        cid = int(str(row["id"]))
        rels = store.list_contribution_relations(cid)
        assert len(rels) == 1
        rid = int(str(rels[0]["id"]))
        assert row["status"] == "draft"
        assert rels[0]["person_id"] is None
        assert rels[0]["person_name"] == "Juan de la Encina (declarado)"
        assert rels[0]["person_resolution_status"] == "needs_person_resolution"

        # Intentar aceptar relación musical sin resolver person_id -> 409 PERSON_UNRESOLVED
        with pytest.raises(ContributionError) as exc:
            service.review_relation(
                contribution_id=cid,
                relation_id=rid,
                action="accept",
                reviewer="admin-1",
                note="",
            )
        assert exc.value.status == 409
        assert exc.value.code == "PERSON_UNRESOLVED"

        # Vincular person_id y aceptar -> pasa a resolved + accepted
        updated = service.review_relation(
            contribution_id=cid,
            relation_id=rid,
            action="accept",
            reviewer="admin-1",
            note="vinculado al catálogo",
            person_id="p-encina-001",
        )
        assert updated is not None
        assert updated["person_id"] == "p-encina-001"
        assert updated["person_resolution_status"] == "resolved"
        assert updated["validation_status"] == "accepted"


class TestUnifiedContributionContract:
    """Contrato único desacoplado de Storage: add_resource sobre work, changes_requested,
    protección post-aceptación, declaración de derechos e idempotencia ante fallo parcial."""

    def test_add_resource_directo_sobre_work_y_validacion_rights(self) -> None:
        service, _ = _store_service()
        with pytest.raises(ContributionError) as exc:
            service.create(
                actor_user_id="u-1",
                operation="add_resource",
                target_kind="work",
                target_id="42",
                declared_source="chorus",
                relations=[],
                representation_exists=None,
                work_exists=lambda wid: wid == "42",
                payload={"rights_declaration": "inventado"},
            )
        assert exc.value.code == "INVALID_RIGHTS_DECLARATION"

        row = service.create(
            actor_user_id="u-1",
            operation="add_resource",
            target_kind="work",
            target_id="42",
            declared_source="chorus",
            relations=[],
            representation_exists=None,
            work_exists=lambda wid: wid == "42",
            payload={"resource_kind": "arrangement", "rights_declaration": "public_domain"},
        )
        assert row["operation"] == "add_resource"
        assert row["target_kind"] == "work"
        assert row["target_id"] == "42"

    def test_changes_requested_permite_corregir_y_reenviar(self) -> None:
        service, _ = _store_service()
        row = service.create(
            actor_user_id="u-1",
            operation="add_resource",
            target_kind="work",
            target_id="42",
            declared_source="omr",
            relations=[],
            representation_exists=None,
            work_exists=lambda _: True,
            payload={"rights_declaration": "public_domain"},
        )
        cid = int(str(row["id"]))
        service.attach_artifact(
            actor_user_id="u-1", contribution_id=cid, file_id=101, kind="MusicXML", is_admin=False
        )
        service.submit(actor_user_id="u-1", contribution_id=cid, is_admin=False)
        service.review(contribution_id=cid, action="in_review", reviewer="adm", note="")
        asked = service.review(
            contribution_id=cid, action="request_changes", reviewer="adm", note="Falta compás 12"
        )
        assert asked is not None and asked["status"] == "changes_requested"

        # Puede adjuntar versión corregida y reenviar a revisión
        service.attach_artifact(
            actor_user_id="u-1", contribution_id=cid, file_id=102, kind="PDF", is_admin=False
        )
        resub = service.submit(actor_user_id="u-1", contribution_id=cid, is_admin=False)
        assert resub["status"] == "submitted"

    def test_no_se_puede_retirar_aportacion_ya_aceptada(self) -> None:
        service, _ = _store_service()
        row = service.create(
            actor_user_id="u-1",
            operation="add_resource",
            target_kind="work",
            target_id="42",
            declared_source="omr",
            relations=[],
            representation_exists=None,
            work_exists=lambda _: True,
            payload={"rights_declaration": "public_domain"},
        )
        cid = int(str(row["id"]))
        service.attach_artifact(
            actor_user_id="u-1", contribution_id=cid, file_id=101, kind="PDF", is_admin=False
        )
        service.submit(actor_user_id="u-1", contribution_id=cid, is_admin=False)
        service.review(contribution_id=cid, action="in_review", reviewer="adm", note="")
        service.review(contribution_id=cid, action="accept", reviewer="adm", note="ok")
        with pytest.raises(ContributionError) as exc:
            service.withdraw(actor_user_id="u-1", contribution_id=cid, is_admin=False)
        assert exc.value.status == 409
        assert exc.value.code == "INVALID_TRANSITION"

    def test_materialize_create_work_reutiliza_work_y_rep_tras_fallo_parcial(self) -> None:
        import types as _types
        from types import SimpleNamespace

        from src.osap.api.platform.contributions import ContributionsMixin
        from src.osap.infrastructure.storage.contribution_uploads import StorageContributionError

        service, store = _store_service()
        row = service.create(
            actor_user_id="u-1",
            operation="create_work",
            target_kind="work",
            target_id=None,
            declared_source="chorus",
            relations=[],
            representation_exists=None,
            payload={"title": "Ave Maria", "origin": "chorus", "type": "score"},
        )
        cid = int(str(row["id"]))
        service.attach_artifact(
            actor_user_id="u-1", contribution_id=cid, file_id=501, kind="PDF", is_admin=False
        )
        service.attach_artifact(
            actor_user_id="u-1", contribution_id=cid, file_id=502, kind="MusicXML", is_admin=False
        )

        calls = {"works": 0, "reps": 0, "resources": 0}
        fail_once = {"flag": True}

        class _FlakyStorage:
            def create_work(self, **_kw: object) -> int:
                calls["works"] += 1
                return 9001

            def create_representation(self, **_kw: object) -> int:
                calls["reps"] += 1
                return 8001

            def create_resource(self, **kw: object) -> dict[str, object]:
                if fail_once["flag"] and kw.get("file_id") == 502:
                    fail_once["flag"] = False
                    raise StorageContributionError("transient error")
                calls["resources"] += 1
                return {"id": 7000 + calls["resources"]}

        fake_api = SimpleNamespace(
            _store=store,
            _container=SimpleNamespace(storage_contributions=lambda: _FlakyStorage()),
            _load_payload=ContributionsMixin._load_payload,
        )
        for name in (
            "_contribution_service",
            "_materialize",
            "_ensure_representation",
            "_create_resources",
        ):
            setattr(fake_api, name, _types.MethodType(getattr(ContributionsMixin, name), fake_api))

        # Primer intento: crea work (9001), rep (8001), file 501 y falla en file 502
        with pytest.raises(ContributionError) as exc:
            fake_api._materialize(cid, row, "admin")
        assert exc.value.status == 502

        # Reintento: NO debe duplicar work ni representation ni file 501; solo crea file 502
        fake_api._materialize(cid, row, "admin")
        assert calls == {"works": 1, "reps": 1, "resources": 2}

    def test_submit_exige_rights_declaration_pero_draft_no(self) -> None:
        service, _ = _store_service()
        row = service.create(
            actor_user_id="u-1",
            operation="add_resource",
            target_kind="work",
            target_id="42",
            declared_source="omr",
            relations=[],
            representation_exists=None,
            work_exists=lambda _: True,
        )
        cid = int(str(row["id"]))
        service.attach_artifact(
            actor_user_id="u-1", contribution_id=cid, file_id=201, kind="PDF", is_admin=False
        )
        with pytest.raises(ContributionError) as exc:
            service.submit(actor_user_id="u-1", contribution_id=cid, is_admin=False)
        assert exc.value.status == 422
        assert exc.value.code == "RIGHTS_DECLARATION_REQUIRED"

    def test_create_work_submit_exige_al_menos_un_archivo(self) -> None:
        service, _ = _store_service()
        row = service.create(
            actor_user_id="u-1",
            operation="create_work",
            target_kind="work",
            target_id=None,
            declared_source="chorus",
            relations=[],
            representation_exists=None,
            payload={
                "title": "Motete",
                "origin": "chorus",
                "type": "score",
                "rights_declaration": "own_creation",
            },
        )
        cid = int(str(row["id"]))
        with pytest.raises(ContributionError) as exc:
            service.submit(actor_user_id="u-1", contribution_id=cid, is_admin=False)
        assert exc.value.status == 422
        assert exc.value.code == "ARTIFACT_REQUIRED"

    def test_resource_kind_separado_de_file_format(self) -> None:
        from src.osap.api.platform.contributions import ContributionsMixin

        service, _ = _store_service()
        with pytest.raises(ContributionError) as exc:
            service.create(
                actor_user_id="u-1",
                operation="add_resource",
                target_kind="work",
                target_id="42",
                declared_source="omr",
                relations=[],
                representation_exists=None,
                work_exists=lambda _: True,
                payload={"resource_kind": "PDF"},
            )
        assert exc.value.code == "INVALID_RESOURCE_KIND"
        assert ContributionsMixin._file_format("partitura.mxl", None) == "MXL"
        assert ContributionsMixin._file_format("partitura.pdf", "application/pdf") == "PDF"

    def test_accept_valida_estado_antes_de_materializar(self) -> None:
        import types as _types
        from types import SimpleNamespace

        from src.osap.api.platform.contributions import ContributionsMixin

        service, store = _store_service()
        row = _create(service)
        cid = int(str(row["id"]))
        service.attach_artifact(
            actor_user_id="u-1", contribution_id=cid, file_id=301, kind="PDF", is_admin=False
        )
        # Sigue en draft (NO ha pasado por submitted -> in_review)
        storage_called = {"n": 0}

        def _should_not_materialize(*_a: object, **_kw: object) -> None:
            storage_called["n"] += 1

        fake_api = SimpleNamespace(
            _store=store,
            _require_admin=lambda _t: None,
            _reviewer=lambda _t: "admin-1",
            _materialize=_should_not_materialize,
        )
        for name in ("_contribution_service", "_contribution_read", "_relation_read", "review_contribution"):
            setattr(fake_api, name, _types.MethodType(getattr(ContributionsMixin, name), fake_api))

        with pytest.raises(ContributionError) as exc:
            fake_api.review_contribution("tok", cid, "accept", "ok")
        assert exc.value.status == 409
        assert exc.value.code == "INVALID_TRANSITION"
        assert storage_called["n"] == 0

