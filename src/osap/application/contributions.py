"""Circuito único de aportaciones (contributions) de OSAP API.

Desacoplado de la estructura interna de `osap-storage`:
- Operaciones canónicas: `create_work` (`target_kind=work`), `add_resource` (`target_kind=work`)
  y `add_file` (`target_kind=resource`). Se mantienen `add_resource` sobre `representation` y
  `add_representation` como alias de compatibilidad mientras dure la transición de Storage.
- Ciclo editorial: `draft → submitted → in_review → accepted | rejected | changes_requested`,
  con reenvío desde `changes_requested → submitted` y retirada (`withdrawn`) únicamente antes
  de la aceptación.
- La materialización real en `osap-storage` la ejecuta el adaptador de `PlatformApi` antes de
  marcar la aportación como `accepted`, con idempotencia por evento en `contribution_events`.
"""

from __future__ import annotations

import json
from typing import Any

OPERATIONS = frozenset({"create_work", "add_representation", "add_resource", "add_file"})
TARGET_KINDS = frozenset({"work", "representation", "resource"})
RELATION_KINDS = frozenset({"musical", "contribution"})
# Códigos de relación **de aportación** (los musicales son los roles existentes del catálogo).
CONTRIBUTION_RELATION_CODES = frozenset(
    {"aportante", "propietario_comparte", "fuente_declarada"}
)
# Declaraciones normalizadas de derechos / procedencia (no equivalen a verificación legal).
RIGHTS_DECLARATIONS = frozenset(
    {
        "own_creation",
        "public_domain",
        "licensed",
        "authorized_by_holder",
        "external_source",
        "unknown_pending",
    }
)
# Tipos semánticos de recurso musical (distintos del formato físico del fichero: PDF/MXL/MIDI).
RESOURCE_KINDS = frozenset(
    {
        "score",
        "edition",
        "arrangement",
        "transcription",
        "adaptation",
        "parts",
        "recording",
        "audio",
    }
)

# Estados del ciclo de vida.
STATUSES = frozenset(
    {"draft", "submitted", "in_review", "changes_requested", "accepted", "rejected", "withdrawn"}
)
# Transiciones administrativas/de envío permitidas (origen -> destino).
_TRANSITIONS: dict[str, dict[str, str]] = {
    "submit": {"draft": "submitted", "changes_requested": "submitted"},
    "in_review": {"submitted": "in_review"},
    "request_changes": {"in_review": "changes_requested"},
    "accept": {"in_review": "accepted"},
    "reject": {"in_review": "rejected"},
}
# Una vez aceptada/publicada no se puede retirar unilateralmente (requiere retirada editorial).
_WITHDRAWABLE = frozenset({"draft", "submitted", "in_review", "changes_requested"})
_ARTIFACT_EDITABLE = frozenset({"draft", "submitted", "changes_requested"})

# Operaciones soportadas (canónicas + alias legacy de transición).
SUPPORTED_OPERATIONS = frozenset({"create_work", "add_representation", "add_resource", "add_file"})

# Campos obligatorios del `payload` por operación (metadatos declarados).
REQUIRED_PAYLOAD: dict[str, tuple[str, ...]] = {
    "create_work": ("title", "origin", "type"),
    "add_representation": ("origin", "type"),
}


class ContributionError(Exception):
    """Error controlado de una aportación (código HTTP + mensaje seguro)."""

    def __init__(self, status: int, code: str, message: str) -> None:
        super().__init__(message)
        self.status = status
        self.code = code
        self.message = message


class ContributionService:
    def __init__(self, store: Any) -> None:
        self._store = store

    # --- alta ---------------------------------------------------------------

    def create(
        self,
        *,
        actor_user_id: str,
        operation: str,
        target_kind: str,
        target_id: str | None,
        declared_source: str | None,
        relations: list[dict[str, Any]] | None,
        representation_exists: Any,
        work_exists: Any = None,
        payload: dict[str, Any] | None = None,
        idempotency_key: str | None = None,
    ) -> dict[str, object]:
        clean_key = (idempotency_key or "").strip() or None
        if clean_key is not None:
            if len(clean_key) > 128:
                raise ContributionError(
                    422, "INVALID_IDEMPOTENCY_KEY", "Idempotency-Key excede 128 caracteres"
                )
            existing = self._store.find_contribution_by_idempotency_key(actor_user_id, clean_key)
            if existing is not None:
                return dict(existing)

        if operation not in SUPPORTED_OPERATIONS:
            raise ContributionError(422, "UNSUPPORTED_OPERATION", "Operación no soportada")
        if operation not in OPERATIONS or target_kind not in TARGET_KINDS:
            raise ContributionError(422, "INVALID_OPERATION", "Operación o destino inválidos")

        data = dict(payload or {})
        rights_decl = data.get("rights_declaration")
        if rights_decl is not None and str(rights_decl).strip() not in RIGHTS_DECLARATIONS:
            raise ContributionError(
                422, "INVALID_RIGHTS_DECLARATION", "Declaración de derechos no válida"
            )
        resource_kind = data.get("resource_kind")
        if resource_kind is not None and str(resource_kind).strip() not in RESOURCE_KINDS:
            raise ContributionError(
                422, "INVALID_RESOURCE_KIND", "Tipo de recurso musical no válido"
            )
        if operation == "add_resource" and target_kind not in ("work", "representation"):
            raise ContributionError(
                422, "INVALID_TARGET", "add_resource requiere target_kind=work (o representation legacy)"
            )
        if operation == "add_file" and target_kind != "resource":
            raise ContributionError(422, "INVALID_TARGET", "add_file requiere target_kind=resource")
        if operation == "add_representation" and target_kind != "work":
            raise ContributionError(
                422, "INVALID_TARGET", "add_representation requiere target_kind=work"
            )
        if operation == "create_work" and target_kind != "work":
            raise ContributionError(422, "INVALID_TARGET", "create_work requiere target_kind=work")
        if operation == "create_work" and target_id:
            raise ContributionError(
                422, "INVALID_TARGET", "create_work no admite target_id (obra nueva)"
            )
        for field in REQUIRED_PAYLOAD.get(operation, ()):
            if not str(data.get(field) or "").strip():
                raise ContributionError(422, "PAYLOAD_REQUIRED", f"{operation}: falta '{field}'")

        if operation != "create_work" and (not target_id or not str(target_id).strip()):
            raise ContributionError(422, "TARGET_REQUIRED", "target_id es obligatorio")
        if (
            operation == "add_resource"
            and target_kind == "representation"
            and representation_exists is not None
            and not representation_exists(str(target_id))
        ):
            raise ContributionError(404, "REPRESENTATION_NOT_FOUND", "La representación no existe")
        if (
            ((operation == "add_resource" and target_kind == "work") or operation == "add_representation")
            and work_exists is not None
            and not work_exists(str(target_id))
        ):
            raise ContributionError(404, "WORK_NOT_FOUND", "La obra no existe")

        clean_relations = [self._validate_relation(r) for r in (relations or [])]
        return dict(
            self._store.add_contribution(
                actor_user_id=actor_user_id,
                operation=operation,
                target_kind=target_kind,
                target_id=str(target_id) if target_id else None,
                declared_source=declared_source,
                payload_json=json.dumps(data) if data else None,
                idempotency_key=clean_key,
                relations=clean_relations,
                actor=actor_user_id,
            )
        )

    def _validate_relation(self, relation: dict[str, Any]) -> dict[str, Any]:
        kind = str(relation.get("relation_kind") or "")
        code = str(relation.get("relation_code") or "").strip()
        if kind not in RELATION_KINDS:
            raise ContributionError(422, "INVALID_RELATION_KIND", "relation_kind inválido")
        if not code:
            raise ContributionError(422, "RELATION_CODE_REQUIRED", "relation_code es obligatorio")
        if kind == "contribution" and code not in CONTRIBUTION_RELATION_CODES:
            raise ContributionError(422, "INVALID_RELATION_CODE", "Código de aportación inválido")
        person_id = str(relation["person_id"]).strip() if relation.get("person_id") else None
        person_name = str(relation["person_name"]).strip() if relation.get("person_name") else None
        if kind == "musical":
            resolution_status = "resolved" if person_id else "needs_person_resolution"
        else:
            resolution_status = "resolved" if person_id else "not_applicable"
        return {
            "relation_kind": kind,
            "relation_code": code,
            "person_id": person_id,
            "person_name": person_name,
            "person_resolution_status": resolution_status,
        }

    # --- adjuntar artefacto -------------------------------------------------

    def check_content_duplicate(
        self,
        *,
        actor_user_id: str,
        contribution_id: int,
        sha256: str | None,
    ) -> dict[str, object] | None:
        """Comprueba idempotencia de contenido (SHA-256) ANTES de subir bytes a Storage.

        - Si el mismo SHA-256 ya está en esta misma aportación → devuelve el artefacto
          (reintento idempotente del lote, sin duplicar subida).
        - Si el mismo SHA-256 ya fue aportado por el mismo usuario al mismo destino en otra
          aportación activa/aceptada → lanza 409 DUPLICATE_CONTENT.
        - Si es para otro destino (o `create_work` distinto) → devuelve None (permitido).
        """
        digest = (sha256 or "").strip().lower()
        if not digest:
            return None
        row = self._store.get_contribution(contribution_id)
        if row is None:
            return None
        existing = self._store.find_contribution_artifact_by_sha256(
            actor_user_id,
            digest,
            contribution_id=contribution_id,
            target_kind=str(row["target_kind"]),
            target_id=str(row["target_id"]) if row.get("target_id") else None,
        )
        if existing is None:
            return None
        if int(str(existing["contribution_id"])) == int(contribution_id):
            return dict(existing)
        raise ContributionError(
            409,
            "DUPLICATE_CONTENT",
            f"Ese fichero ya fue aportado a este destino en la aportación #{existing['contribution_id']}",
        )

    def attach_artifact(
        self,
        *,
        actor_user_id: str,
        contribution_id: int,
        file_id: int,
        kind: str | None,
        is_admin: bool,
        sha256: str | None = None,
    ) -> dict[str, object]:
        row = self._get_owned(actor_user_id, contribution_id, is_admin)
        if str(row["status"]) not in _ARTIFACT_EDITABLE:
            raise ContributionError(409, "INVALID_STATE", "No se pueden adjuntar artefactos en este estado")
        if not isinstance(file_id, int) or file_id <= 0:
            raise ContributionError(422, "INVALID_FILE_ID", "file_id inválido")
        digest = (sha256 or "").strip().lower() or None
        if digest is not None:
            dup = self.check_content_duplicate(
                actor_user_id=actor_user_id, contribution_id=contribution_id, sha256=digest
            )
            if dup is not None:
                return dict(row)
        if self._store.contribution_artifact_exists(contribution_id, file_id):
            raise ContributionError(409, "ARTIFACT_DUPLICATE", "Ese fichero ya está adjunto")
        self._store.add_contribution_artifact(
            contribution_id=contribution_id,
            file_id=file_id,
            kind=kind,
            sha256=digest,
            actor=actor_user_id,
        )
        result = self._store.get_contribution(contribution_id)
        assert result is not None
        return dict(result)

    # --- envío y retirada ---------------------------------------------------

    def prepare_revision(
        self,
        *,
        actor_user_id: str,
        contribution_id: int,
        payload: dict[str, Any] | None,
        declared_source: str | None,
        is_admin: bool,
        relations: list[dict[str, Any]] | None = None,
    ) -> dict[str, object]:
        """Prepara un reenvío tras `changes_requested`: sustituye los artefactos activos
        anteriores (conservándolos en `contribution_events`) y actualiza payload/derechos."""
        row = self._get_owned(actor_user_id, contribution_id, is_admin)
        if str(row["status"]) != "changes_requested":
            raise ContributionError(
                409,
                "INVALID_STATE",
                "Solo se pueden sustituir artefactos y datos cuando el estado es changes_requested",
            )
        merged = self._load_payload(row.get("payload_json"))
        if payload:
            merged.update(payload)
        rights_decl = merged.get("rights_declaration")
        if rights_decl is not None and str(rights_decl).strip() not in RIGHTS_DECLARATIONS:
            raise ContributionError(
                422, "INVALID_RIGHTS_DECLARATION", "Declaración de derechos no válida"
            )
        resource_kind = merged.get("resource_kind")
        if resource_kind is not None and str(resource_kind).strip() not in RESOURCE_KINDS:
            raise ContributionError(
                422, "INVALID_RESOURCE_KIND", "Tipo de recurso musical no válido"
            )
        clean_relations = [self._validate_relation(r) for r in relations] if relations is not None else None
        self._store.clear_contribution_artifacts(
            contribution_id=contribution_id, actor=actor_user_id
        )
        if clean_relations is not None:
            self._store.replace_pending_contribution_relations(
                contribution_id=contribution_id,
                relations=clean_relations,
                actor=actor_user_id,
            )
        return dict(
            self._store.update_contribution_revision(
                contribution_id=contribution_id,
                payload_json=json.dumps(merged) if merged else None,
                declared_source=declared_source,
                actor=actor_user_id,
            )
        )

    def submit(self, *, actor_user_id: str, contribution_id: int, is_admin: bool) -> dict[str, object]:
        row = self._get_owned(actor_user_id, contribution_id, is_admin)
        self._ensure_transition("submit", str(row["status"]))
        if not self._store.list_contribution_artifacts(contribution_id):
            raise ContributionError(422, "ARTIFACT_REQUIRED", "Falta adjuntar al menos un fichero")
        payload = self._load_payload(row.get("payload_json"))
        rights = str(payload.get("rights_declaration") or "").strip()
        if rights not in RIGHTS_DECLARATIONS:
            raise ContributionError(
                422,
                "RIGHTS_DECLARATION_REQUIRED",
                "Debes indicar la declaración de derechos y procedencia antes de enviar a revisión",
            )
        return dict(
            self._store.set_contribution_status(
                contribution_id=contribution_id,
                status="submitted",
                reviewed_by=None,
                review_note=None,
                event_type="submitted",
                actor=actor_user_id,
            )
        )

    def withdraw(self, *, actor_user_id: str, contribution_id: int, is_admin: bool) -> dict[str, object]:
        row = self._get_owned(actor_user_id, contribution_id, is_admin)
        current = str(row["status"])
        if current not in _WITHDRAWABLE:
            raise ContributionError(409, "INVALID_TRANSITION", "No se puede retirar en este estado")
        return dict(
            self._store.set_contribution_status(
                contribution_id=contribution_id,
                status="withdrawn",
                reviewed_by=None,
                review_note=None,
                event_type="withdrawn",
                actor=actor_user_id,
            )
        )

    # --- consulta -----------------------------------------------------------

    def get(self, *, actor_user_id: str, contribution_id: int, is_admin: bool) -> dict[str, object] | None:
        row = self._store.get_contribution(contribution_id)
        if row is None:
            return None
        if not is_admin and str(row["actor_user_id"]) != actor_user_id:
            return None
        return dict(row)

    def list_mine(self, *, actor_user_id: str, limit: int, offset: int) -> tuple[list[dict[str, object]], int]:
        rows, total = self._store.list_contributions_by_actor(
            actor_user_id, limit=limit, offset=offset
        )
        return list(rows), int(total)

    def list_for_review(
        self, *, status: str | None, limit: int, offset: int
    ) -> tuple[list[dict[str, object]], int]:
        statuses = [status] if status else ["submitted", "in_review"]
        rows, total = self._store.list_contributions_for_review(
            statuses, limit=limit, offset=offset
        )
        return list(rows), int(total)

    # --- revisión administrativa -------------------------------------------

    def ensure_can_review(self, *, contribution_id: int, action: str) -> dict[str, object] | None:
        """Valida existencia, acción y transición editorial ANTES de materializar en Storage."""
        row = self._store.get_contribution(contribution_id)
        if row is None:
            return None
        if action not in ("in_review", "request_changes", "accept", "reject"):
            raise ContributionError(422, "INVALID_ACTION", "Acción de revisión inválida")
        self._ensure_transition(action, str(row["status"]))
        return dict(row)

    def review(self, *, contribution_id: int, action: str, reviewer: str, note: str) -> dict[str, object] | None:
        row = self.ensure_can_review(contribution_id=contribution_id, action=action)
        if row is None:
            return None
        target = _TRANSITIONS[action][str(row["status"])]
        return dict(
            self._store.set_contribution_status(
                contribution_id=contribution_id,
                status=target,
                reviewed_by=reviewer,
                review_note=note or None,
                event_type=f"status:{target}",
                actor=reviewer,
            )
        )

    def review_relation(
        self,
        *,
        contribution_id: int,
        relation_id: int,
        action: str,
        reviewer: str,
        note: str,
        person_id: str | None = None,
    ) -> dict[str, object] | None:
        if action not in ("accept", "reject"):
            raise ContributionError(422, "INVALID_ACTION", "Acción de relación inválida")
        existing = self._store.get_contribution_relation(contribution_id, relation_id)
        if existing is None:
            return None
        resolved_person_id = (person_id or "").strip() or None
        current_person_id = str(existing["person_id"]).strip() if existing.get("person_id") else None
        effective_person_id = resolved_person_id or current_person_id
        if (
            action == "accept"
            and str(existing.get("relation_kind")) == "musical"
            and not effective_person_id
        ):
            raise ContributionError(
                409,
                "PERSON_UNRESOLVED",
                "Debe resolverse la persona (person_id) antes de aceptar la relación musical",
            )
        new_resolution_status = "resolved" if resolved_person_id else None
        status = "accepted" if action == "accept" else "rejected"
        result = self._store.update_contribution_relation_validation(
            contribution_id=contribution_id,
            relation_id=relation_id,
            validation_status=status,
            validated_by=reviewer,
            actor=reviewer,
            note=note or None,
            person_id=resolved_person_id,
            person_resolution_status=new_resolution_status,
        )
        return dict(result) if result is not None else None

    # --- materialización (registro) -----------------------------------------

    def record_materialization(
        self, *, contribution_id: int, file_id: int, resource_id: int, work_id: int, actor: str
    ) -> None:
        """Registra (append-only) que un artifact se materializó como recurso de catálogo."""
        self._store.add_contribution_event(
            contribution_id=contribution_id,
            event_type="materialized",
            detail_json=json.dumps(
                {"file_id": file_id, "resource_id": resource_id, "work_id": work_id}
            ),
            actor=actor,
        )

    def materialized_file_ids(self, contribution_id: int) -> set[int]:
        """`file_id`s ya materializados (idempotencia ante reintentos)."""
        result: set[int] = set()
        for event in self._store.list_contribution_events(contribution_id):
            if str(event.get("event_type")) != "materialized":
                continue
            try:
                detail = json.loads(str(event.get("detail_json") or "{}"))
            except ValueError:
                continue
            if isinstance(detail, dict) and detail.get("file_id") is not None:
                result.add(int(detail["file_id"]))
        return result

    def record_work_materialization(
        self, *, contribution_id: int, work_id: int, actor: str
    ) -> None:
        """Registra el `work_id` creado en Storage para reutilizarlo en reintentos."""
        self._store.add_contribution_event(
            contribution_id=contribution_id,
            event_type="materialized_work",
            detail_json=json.dumps({"work_id": work_id}),
            actor=actor,
        )

    def materialized_work_id(self, contribution_id: int) -> int | None:
        for event in self._store.list_contribution_events(contribution_id):
            if str(event.get("event_type")) != "materialized_work":
                continue
            try:
                detail = json.loads(str(event.get("detail_json") or "{}"))
            except ValueError:
                continue
            if isinstance(detail, dict) and detail.get("work_id") is not None:
                return int(detail["work_id"])
        return None

    def record_representation_materialization(
        self, *, contribution_id: int, work_id: int, representation_id: int, actor: str
    ) -> None:
        """Registra la `representation_id` contenedora creada en Storage para reintentos."""
        self._store.add_contribution_event(
            contribution_id=contribution_id,
            event_type="materialized_representation",
            detail_json=json.dumps({"work_id": work_id, "representation_id": representation_id}),
            actor=actor,
        )

    def materialized_representation_id(self, contribution_id: int) -> int | None:
        for event in self._store.list_contribution_events(contribution_id):
            if str(event.get("event_type")) != "materialized_representation":
                continue
            try:
                detail = json.loads(str(event.get("detail_json") or "{}"))
            except ValueError:
                continue
            if isinstance(detail, dict) and detail.get("representation_id") is not None:
                return int(detail["representation_id"])
        return None

    # --- helpers ------------------------------------------------------------

    def _get_owned(self, actor_user_id: str, contribution_id: int, is_admin: bool) -> dict[str, object]:
        row = self._store.get_contribution(contribution_id)
        if row is None:
            raise ContributionError(404, "NOT_FOUND", "Aportación no encontrada")
        if not is_admin and str(row["actor_user_id"]) != actor_user_id:
            raise ContributionError(403, "FORBIDDEN", "No es tu aportación")
        return dict(row)

    def _ensure_transition(self, action: str, current: str) -> None:
        if current not in _TRANSITIONS.get(action, {}):
            raise ContributionError(
                409, "INVALID_TRANSITION", f"Transición no permitida: {current} → {action}"
            )

    @staticmethod
    def _load_payload(raw: object) -> dict[str, Any]:
        try:
            data = json.loads(str(raw or "{}"))
        except ValueError:
            return {}
        return data if isinstance(data, dict) else {}
