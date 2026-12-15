"""V1 — Servicio de compositores (consulta pública + fusión admin).

Consulta: delegada a osap-storage con scope ``storage:read`` (pública, sin autenticación de
usuario). Fusión: exige ``UserPrincipal`` con ``role=admin`` y delega con scope
``storage:admin``. Nunca se usa ``tier`` para autorizar.
"""

from src.osap.domain.errors import (
    AiNotConfiguredError,
    AiUnavailableError,
    ProposalNotAssignableError,
    ProposalStateError,
    StorageUnavailableError,
)
from src.osap.domain.principal import Principal, UserPrincipal
from src.osap.domain.votes import ForbiddenError, UnauthenticatedError, WorkNotFoundError
from src.osap.infrastructure.storage.storage_composer_client import StorageComposerClient
from src.osap.ports.votes import IAuthenticator


class ComposersService:
    """Casos de uso de compositores (backend: osap-storage)."""

    def __init__(
        self,
        client: StorageComposerClient,
        authenticator: IAuthenticator,
        *,
        read_only: bool = False,
    ) -> None:
        self._client = client
        self._authenticator = authenticator
        self._read_only = read_only

    # -- consulta (pública) --------------------------------------------------

    def list_composers(
        self,
        q: str | None,
        limit: int,
        offset: int,
        review: str | None = None,
        public: bool = False,
        *,
        visible: str | None = None,
        epoch: int | None = None,
        genre: int | None = None,
        instrument: int | None = None,
    ) -> dict[str, object]:
        return self._client.list_composers(
            q,
            limit,
            offset,
            review,
            public,
            visible=visible,
            epoch=epoch,
            genre=genre,
            instrument=instrument,
        )

    def list_persons(
        self,
        roles: tuple[str, ...],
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
        """Personas por rol (modelo nuevo `persons`); `/composers` es `role=composer`."""
        return self._client.list_persons(
            roles,
            q,
            limit,
            offset,
            review,
            public,
            epoch=epoch,
            genre=genre,
            instrument=instrument,
        )

    def list_epochs(self) -> list[dict[str, object]]:
        """Catálogo de épocas históricas (osap-storage)."""
        return self._client.list_epochs()

    def list_genres(self) -> list[dict[str, object]]:
        return self._client.list_genres()

    def list_instrument_categories(self) -> list[dict[str, object]]:
        return self._client.list_instrument_categories()

    def list_instruments(self) -> list[dict[str, object]]:
        return self._client.list_instruments()

    def list_ensembles(self) -> list[dict[str, object]]:
        return self._client.list_ensembles()

    def get_composer(self, person_id: str) -> dict[str, object] | None:
        return self._client.get_composer(person_id)

    def get_composer_admin_detail(self, person_id: str) -> dict[str, object] | None:
        return self._client.get_composer_admin_detail(person_id)

    def get_composer_biography(self, person_id: str) -> dict[str, object] | None:
        return self._client.get_composer_biography(person_id)

    def composer_works(
        self,
        person_id: str,
        limit: int,
        offset: int,
        *,
        enrich_tags: bool = True,
    ) -> dict[str, object]:
        return self._client.composer_works(
            person_id, limit, offset, enrich_tags=enrich_tags
        )

    def get_work(self, work_id: str) -> dict[str, object] | None:
        return self._client.get_work(work_id)

    # -- administración (fusión) ---------------------------------------------

    def merge_composers(self, token: str | None, target_id: str, source_ids: list[str]) -> dict[str, object]:
        self.require_admin(token)
        self._ensure_writable()
        status, doc = self._client.merge_composers(target_id, source_ids)
        if not 200 <= status < 300:
            if status == 404:
                raise WorkNotFoundError("Composer not found")
            raise ForbiddenError(f"Storage rejected merge (HTTP {status})")
        return doc

    def create_composer(self, token: str | None, name: str) -> dict[str, object]:
        self.require_admin(token)
        self._ensure_writable()
        doc = self._client.create_composer(name)
        if doc is None:
            raise ForbiddenError("Storage rejected composer creation")
        return doc

    def review_composer(self, token: str | None, person_id: str, review_status: str) -> dict[str, object]:
        self.require_admin(token)
        self._ensure_writable()
        status, doc = self._client.review_composer(person_id, review_status)
        if not 200 <= status < 300:
            if status == 404:
                raise WorkNotFoundError("Composer not found")
            raise ForbiddenError(f"Storage rejected review (HTTP {status})")
        return doc

    def add_alias(self, token: str | None, person_id: str, alias: str) -> dict[str, object]:
        self.require_admin(token)
        self._ensure_writable()
        doc = self._client.add_alias(person_id, alias)
        if doc is None:
            raise ForbiddenError("Storage rejected alias creation")
        return doc

    def list_aliases(self, token: str | None, person_id: str) -> list[dict[str, object]]:
        self.require_admin(token)
        return self._client.list_aliases(person_id)

    def move_alias(
        self, token: str | None, alias_id: int, from_person_id: str, target_person_id: str
    ) -> dict[str, object]:
        self.require_admin(token)
        self._ensure_writable()
        doc = self._client.move_alias(alias_id, from_person_id, target_person_id)
        if doc is None:
            raise ForbiddenError("Storage rejected alias move")
        return doc

    def promote_alias(self, token: str | None, person_id: str, alias_id: int) -> dict[str, object]:
        self.require_admin(token)
        self._ensure_writable()
        doc = self._client.promote_alias(person_id, alias_id)
        if doc is None:
            raise ForbiddenError("Storage rejected alias promote")
        return doc

    def set_attribution(self, token: str | None, person_ids: list[str], attribution_type: str) -> dict[str, object]:
        self.require_admin(token)
        self._ensure_writable()
        doc = self._client.set_attribution(person_ids, attribution_type)
        if doc is None:
            raise ForbiddenError("Storage rejected set-attribution")
        return doc

    def composer_review_stats(self, token: str | None) -> dict[str, int]:
        self.require_admin(token)
        return self._client.composer_review_stats()

    def storage_statistics(self) -> dict[str, int]:
        return self._client.storage_statistics()

    def catalogues(self, prefix: str | None = None, composer: str | None = None) -> list[dict[str, object]]:
        return self._client.catalogues(prefix, composer)

    def storage_read_token(self) -> str:
        return self._client.storage_read_token()

    def storage_base_url(self) -> str:
        return self._client.storage_base_url()

    def storage_admin_token(self) -> str:
        return self._client.storage_admin_token()

    # -- atribución asistida por IA (propuestas + revisión humana) ------------
    #
    # Gemini solo propone; aceptar una propuesta es lo único que escribe en
    # `works_person_roles` (y lo audita osap-storage en `work_attribution_history`).

    def list_work_attribution_proposals(
        self, token: str | None, status_filter: str | None, limit: int, offset: int
    ) -> dict[str, object]:
        self.require_admin(token)
        return self._storage_result(
            self._client.list_work_attribution_proposals(status_filter, limit, offset)
        )

    def get_work_attribution_proposal(self, token: str | None, proposal_id: int) -> dict[str, object]:
        self.require_admin(token)
        return self._storage_result(self._client.get_work_attribution_proposal(proposal_id))

    def propose_work_attribution(
        self, token: str | None, work_id: int, batch_id: str | None = None, force: bool = False
    ) -> dict[str, object]:
        self.require_admin(token)
        self._ensure_writable()
        return self._storage_result(self._client.propose_work_attribution(work_id, batch_id, force))

    def review_work_attribution_proposal(
        self, token: str | None, proposal_id: int, action: str, note: str | None
    ) -> dict[str, object]:
        # La identidad del revisor se deriva del token: nunca del cuerpo de la petición.
        principal = self.require_admin(token)
        self._ensure_writable()
        return self._storage_result(
            self._client.review_work_attribution_proposal(proposal_id, action, note, principal.user_id)
        )

    @classmethod
    def _storage_result(cls, status_doc: tuple[int, dict[str, object]]) -> dict[str, object]:
        """Traduce la respuesta de storage a errores de dominio (conservando el código real)."""
        status, doc = status_doc
        if 200 <= status < 300:
            return doc
        code, message = cls._storage_error(doc)
        if status == 503:
            if code == "AI_UNAVAILABLE":
                raise AiUnavailableError(message or "Gemini no disponible")
            raise AiNotConfiguredError(message or "IA no configurada")
        if status == 409:
            if code == "PROPOSAL_NOT_PENDING":
                raise ProposalStateError(message or "La propuesta ya no está pendiente")
            raise ProposalNotAssignableError(message or "No se puede aceptar la propuesta")
        if status == 404:
            raise WorkNotFoundError(message or "Attribution proposal not found")
        if status in (401, 403):
            raise ForbiddenError(message or f"Storage rejected the request (HTTP {status})")
        if status >= 500:
            # Nunca disfrazar un 5xx de storage (DB/IA) como un 403 de autorización.
            raise StorageUnavailableError(message or f"Storage error (HTTP {status})")
        raise ForbiddenError(message or f"Storage rejected the request (HTTP {status})")

    @staticmethod
    def _storage_error(doc: dict[str, object]) -> tuple[str, str]:
        """Extrae `(code, message)` del `detail` estructurado que devuelve osap-storage."""
        detail = doc.get("detail")
        if isinstance(detail, dict):
            code = str(detail.get("code") or "")
            message = str(detail.get("message") or "")
            return code, message
        if isinstance(detail, str):
            return "", detail
        return "", ""


    def _ensure_writable(self) -> None:
        if self._read_only:
            raise ForbiddenError("Storage is remote; this environment is read-only")

    def require_admin(self, token: str | None) -> UserPrincipal:
        principal: Principal | None = self._authenticator.resolve(token)
        if not isinstance(principal, UserPrincipal):
            raise UnauthenticatedError("Missing or invalid access token")
        if not principal.has_role("admin"):
            raise ForbiddenError("Admin role required")
        return principal
