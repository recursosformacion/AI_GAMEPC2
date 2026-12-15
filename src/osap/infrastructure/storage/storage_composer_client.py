"""V1 — Cliente de compositores vía el contrato de osap-storage.

osap-api no inventa contratos: usa los endpoints administrativos existentes de
osap-storage (`/api/admin/composers*`) como backend. Consulta con scope ``storage:read``;
fusión con ``storage:admin``. Solo osap-api se autentica como SERVICE; nunca se reenvía el
JWT del usuario.
"""

import json
import logging
import urllib.error
import urllib.parse
import urllib.request
from collections.abc import Iterable

from src.osap.domain.person_roles import role_names
from src.osap.ports.service_token import IServiceTokenProvider

_LOGGER = logging.getLogger("osap.storage")

_USER_AGENT = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36"
)


class StorageComposerError(Exception):
    """osap-storage no respondió correctamente a una operación de compositores."""


class StorageComposerClient:
    """Cliente de los endpoints de compositores de osap-storage (HTTP).

    Consulta usa el token de servicio normal (``storage:read``). La fusión usa un
    proveedor de token **administrativo** separado (``storage:admin``); nunca se concede
    ``storage:admin`` al cliente normal de osap-api.
    """

    def __init__(
        self,
        base_url: str = "https://storage.openmusicrepository.com",
        timeout: int = 15,
        token_provider: IServiceTokenProvider | None = None,
        admin_token_provider: IServiceTokenProvider | None = None,
    ) -> None:
        self._base_url = base_url.rstrip("/")
        self._timeout = timeout
        self._token_provider = token_provider
        self._admin_token_provider = admin_token_provider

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
        return self.list_persons(
            ("composer",),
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
        roles: Iterable[str],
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
        """Personas por rol (`role=composer,arranger`) con la forma v1 (`items`/`total`).

        Con `public=True` usa `/api/v1/persons`, que filtra las no visibles y pagina sobre el
        resultado ya filtrado. **Si ese endpoint falla, NO se degrada a `/api/admin/persons`**
        (que devuelve también las no visibles): se devuelve una lista vacía. El mantenimiento
        pide explícitamente `public=False`.
        """
        role_value = ",".join(roles)
        query = {"role": role_value, "limit": str(limit), "offset": str(offset)}
        if q:
            query["q"] = q
        if review:
            query["review"] = review
        if visible:
            query["visible"] = visible
        if epoch is not None:
            query["epoch"] = str(epoch)
        if genre is not None:
            query["genre"] = str(genre)
        if instrument is not None:
            query["instrument"] = str(instrument)
        legacy_query = {
            k: v for k, v in query.items() if k not in {"role", "epoch", "genre", "instrument"}
        }
        if public:
            status, doc = self._perform(
                "GET",
                f"/api/v1/persons?{urllib.parse.urlencode(query)}",
                None,
                "storage:read",
                self._token_provider,
            )
            if 200 <= status < 300 and isinstance(doc, dict):
                return _with_role_names(doc)
            return {"items": [], "total": 0}
        status, doc = self._call_persons_first(
            "GET",
            f"/api/admin/persons?{urllib.parse.urlencode(query)}",
            scope="storage:admin",
            provider=self._admin_token_provider,
        )
        if 200 <= status < 300 and isinstance(doc, dict):
            return _with_role_names(doc)
        # La variante antigua no entiende `role`: se reintenta sin él (solo compositores).
        status, doc = self._perform(
            "GET",
            f"/api/admin/composers?{urllib.parse.urlencode(legacy_query)}",
            None,
            "storage:admin",
            self._admin_token_provider,
        )
        if 200 <= status < 300 and isinstance(doc, dict):
            return _with_role_names(doc)
        return {"items": [], "total": 0}

    def get_composer(self, person_id: str) -> dict[str, object] | None:
        status, doc = self._call_persons_first(
            "GET",
            f"/api/admin/persons/{_q(person_id)}",
            scope="storage:admin",
            provider=self._admin_token_provider,
        )
        if 200 <= status < 300 and isinstance(doc, dict):
            return doc
        return None

    def get_composer_admin_detail(self, person_id: str) -> dict[str, object] | None:
        """Detalle completo del maestro (incluye identificadores y referencias).

        Se usa en las fichas SEO para poder emitir `sameAs`, imagen y bibliografía.
        """
        status, doc = self._call_persons_first(
            "GET",
            f"/api/admin/composers/{_q(person_id)}",
            scope="storage:admin",
            provider=self._admin_token_provider,
        )
        if 200 <= status < 300 and isinstance(doc, dict):
            return doc
        return None

    def get_composer_biography(self, person_id: str) -> dict[str, object] | None:
        """Detalle público de una persona con su biografía (endpoint público de storage)."""
        status, doc = self._call_persons_first(
            "GET",
            f"/api/v1/persons/{_q(person_id)}",
            scope="storage:read",
            provider=self._token_provider,
        )
        if 200 <= status < 300 and isinstance(doc, dict):
            return doc
        return None

    def composer_works(
        self,
        person_id: str,
        limit: int,
        offset: int,
        *,
        enrich_tags: bool = True,
    ) -> dict[str, object]:
        path = f"/api/admin/persons/{_q(person_id)}/works?limit={limit}&offset={offset}"
        status, doc = self._call_persons_first(
            "GET", path, scope="storage:admin", provider=self._admin_token_provider
        )
        if not 200 <= status < 300 or not isinstance(doc, dict):
            return {"items": [], "total": 0}
        if not enrich_tags:
            # Las fichas SEO solo necesitan id/título/catálogo. Evitar una petición
            # HTTP por obra (hasta 300) mantiene la página en milisegundos.
            return {"items": list(doc.get("items") or []), "total": _as_int(doc.get("total"))}
        items = doc.get("items")
        enriched: list[dict[str, object]] = []
        for item in items if isinstance(items, list) else []:
            if not isinstance(item, dict):
                continue
            entry = dict(item)
            entry["tags"] = self._work_tags(_as_int(item.get("work_id")))
            enriched.append(entry)
        return {"items": enriched, "total": _as_int(doc.get("total"))}

    def _work_tags(self, work_id: int) -> str | None:
        status, doc = self._call("GET", f"/api/v1/works/{_q(str(work_id))}", scope="storage:read")
        if 200 <= status < 300 and isinstance(doc, dict):
            work = doc.get("work")
            if isinstance(work, dict):
                tags = work.get("tags")
                return _as_str(tags) or None
        return None

    def get_work(self, work_id: str) -> dict[str, object] | None:
        """Devuelve el detalle completo de una obra (work + resources) para inspección."""
        status, doc = self._call("GET", f"/api/v1/works/{_q(work_id)}", scope="storage:read")
        if 200 <= status < 300 and isinstance(doc, dict):
            return doc
        return None

    def merge_composers(self, target_id: str, source_ids: list[str]) -> tuple[int, dict[str, object]]:
        payload: dict[str, object] = {"source_ids": source_ids}
        status, doc = self._call(
            "POST",
            f"/api/admin/composers/{_q(target_id)}/merge",
            payload=payload,
            scope="storage:admin",
            provider=self._admin_token_provider,
        )
        if 200 <= status < 300 and isinstance(doc, dict):
            return status, doc
        return status, {}

    def create_composer(self, name: str) -> dict[str, object] | None:
        payload: dict[str, object] = {"name": name}
        status, doc = self._call(
            "POST",
            "/api/admin/composers",
            payload=payload,
            scope="storage:admin",
            provider=self._admin_token_provider,
        )
        if 200 <= status < 300 and isinstance(doc, dict):
            return doc
        return None

    def review_composer(self, person_id: str, review_status: str) -> tuple[int, dict[str, object]]:
        payload: dict[str, object] = {"review_status": review_status}
        status, doc = self._call(
            "POST",
            f"/api/admin/composers/{_q(person_id)}/review",
            payload=payload,
            scope="storage:admin",
            provider=self._admin_token_provider,
        )
        if 200 <= status < 300 and isinstance(doc, dict):
            return status, doc
        return status, {}

    def composer_review_stats(self) -> dict[str, int]:
        status, doc = self._call(
            "GET",
            "/api/admin/composers/stats",
            scope="storage:admin",
            provider=self._admin_token_provider,
        )
        if 200 <= status < 300 and isinstance(doc, dict):
            return {str(k): _as_int(v) for k, v in doc.items()}
        return {"total": 0, "correct": 0, "incorrect": 0, "reviewed": 0, "not_reviewed": 0}

    def storage_statistics(self) -> dict[str, int]:
        """Estadísticas del repositorio de osap-storage (endpoint público)."""
        status, doc = self._call(
            "GET",
            "/api/v1/statistics",
            scope="storage:read",
            provider=self._token_provider,
        )
        if 200 <= status < 300 and isinstance(doc, dict):
            return {str(k): _as_int(v) for k, v in doc.items()}
        return {"archives": 0, "entries": 0, "files": 0, "bytes": 0}

    def add_alias(self, person_id: str, alias: str) -> dict[str, object] | None:
        status, doc = self._call(
            "POST",
            f"/api/admin/composers/{_q(person_id)}/aliases",
            payload={"alias": alias},
            scope="storage:admin",
            provider=self._admin_token_provider,
        )
        return doc if 200 <= status < 300 and isinstance(doc, dict) else None

    def list_aliases(self, person_id: str) -> list[dict[str, object]]:
        status, doc = self._call(
            "GET",
            f"/api/admin/composers/{_q(person_id)}/aliases",
            scope="storage:admin",
            provider=self._admin_token_provider,
        )
        if 200 <= status < 300 and isinstance(doc, list):
            return [d for d in doc if isinstance(d, dict)]
        return []

    def move_alias(
        self, alias_id: int, from_person_id: str, target_person_id: str
    ) -> dict[str, object] | None:
        status, doc = self._call(
            "POST",
            f"/api/admin/composers/{_q(from_person_id)}/aliases/{alias_id}/move",
            payload={"from_person_id": from_person_id, "target_person_id": target_person_id},
            scope="storage:admin",
            provider=self._admin_token_provider,
        )
        return doc if 200 <= status < 300 and isinstance(doc, dict) else None

    def promote_alias(self, person_id: str, alias_id: int) -> dict[str, object] | None:
        status, doc = self._call(
            "POST",
            f"/api/admin/composers/{_q(person_id)}/aliases/{alias_id}/promote",
            payload={},
            scope="storage:admin",
            provider=self._admin_token_provider,
        )
        return doc if 200 <= status < 300 and isinstance(doc, dict) else None

    def set_attribution(self, person_ids: list[str], attribution_type: str) -> dict[str, object] | None:
        status, doc = self._call(
            "POST",
            "/api/admin/composers/set-attribution",
            payload={"person_ids": person_ids, "attribution_type": attribution_type},
            scope="storage:admin",
            provider=self._admin_token_provider,
        )
        return doc if 200 <= status < 300 and isinstance(doc, dict) else None


    # -- atribución asistida por IA (osap-storage /api/admin/work-person-ai) ---
    #
    # Gemini solo propone: estas llamadas listan/consultan/revisan propuestas. La asignación
    # efectiva (y su auditoría en work_attribution_history) ocurre en osap-storage al aceptar.

    def propose_work_attribution(
        self, work_id: int, batch_id: str | None, force: bool
    ) -> tuple[int, dict[str, object]]:
        """Sin `force`, storage devuelve la última propuesta con `reused=true` (sin llamar a la IA)."""
        payload: dict[str, object] = {"batch_id": batch_id} if batch_id else {}
        query = "?force=true" if force else ""
        status, doc = self._call(
            "POST",
            f"/api/admin/work-person-ai/propose/{int(work_id)}{query}",
            payload=payload,
            scope="storage:admin",
            provider=self._admin_token_provider,
        )
        return status, doc if isinstance(doc, dict) else {}

    def list_work_attribution_proposals(
        self, status_filter: str | None, limit: int, offset: int
    ) -> tuple[int, dict[str, object]]:
        query: dict[str, str] = {"limit": str(limit), "offset": str(offset)}
        if status_filter:
            query["status"] = status_filter
        status, doc = self._call(
            "GET",
            f"/api/admin/work-person-ai?{urllib.parse.urlencode(query)}",
            scope="storage:admin",
            provider=self._admin_token_provider,
        )
        return status, doc if isinstance(doc, dict) else {}

    def get_work_attribution_proposal(self, proposal_id: int) -> tuple[int, dict[str, object]]:
        status, doc = self._call(
            "GET",
            f"/api/admin/work-person-ai/{int(proposal_id)}",
            scope="storage:admin",
            provider=self._admin_token_provider,
        )
        return status, doc if isinstance(doc, dict) else {}

    def review_work_attribution_proposal(
        self, proposal_id: int, action: str, note: str | None, reviewed_by: str | None
    ) -> tuple[int, dict[str, object]]:
        status, doc = self._call(
            "POST",
            f"/api/admin/work-person-ai/{int(proposal_id)}/review",
            payload={"action": action, "note": note, "reviewed_by": reviewed_by},
            scope="storage:admin",
            provider=self._admin_token_provider,
        )
        return status, doc if isinstance(doc, dict) else {}

    def catalogues(self, prefix: str | None = None, composer: str | None = None) -> list[dict[str, object]]:
        query = {}
        if prefix:
            query["prefix"] = prefix
        if composer:
            query["composer"] = composer
        suffix = f"?{urllib.parse.urlencode(query)}" if query else ""
        status, doc = self._call(
            "GET",
            f"/api/v1/catalogues{suffix}",
            scope="storage:read",
            provider=self._token_provider,
        )
        if 200 <= status < 300 and isinstance(doc, list):
            return [d for d in doc if isinstance(d, dict)]
        return []

    def list_epochs(self) -> list[dict[str, object]]:
        """Catálogo público de épocas históricas (storage `/api/v1/epochs`)."""
        return self._get_list("/api/v1/epochs")

    def list_genres(self) -> list[dict[str, object]]:
        return self._get_list("/api/v1/genres")

    def list_instrument_categories(self) -> list[dict[str, object]]:
        return self._get_list("/api/v1/instrument-categories")

    def list_instruments(self) -> list[dict[str, object]]:
        return self._get_list("/api/v1/instruments")

    def list_ensembles(self) -> list[dict[str, object]]:
        return self._get_list("/api/v1/ensembles")

    def _get_list(self, path: str) -> list[dict[str, object]]:
        status, doc = self._call("GET", path, scope="storage:read", provider=self._token_provider)
        if 200 <= status < 300 and isinstance(doc, list):
            return [d for d in doc if isinstance(d, dict)]
        return []

    def storage_base_url(self) -> str:
        return self._base_url

    def storage_admin_token(self) -> str:
        """Token de servicio storage:admin (client_credentials) para la web de administración."""
        if self._admin_token_provider is not None:
            try:
                # Handoff al navegador: nunca reutilizar un token cacheado que pueda
                # estar a punto de caducar (dejaba la sesión admin con segundos de vida).
                return self._admin_token_provider.token(("storage:admin",), force_refresh=True)
            except Exception:  # noqa: BLE001
                return ""
        return ""

    def storage_read_token(self) -> str:
        """Token de servicio storage:read, para que osap-api pueda traer ficheros internos.

        El endpoint `/api/download/{id}` de storage exige este token: así una llamada
        externa no puede saltarse la cuota de OMR de osap-api.
        """
        if self._token_provider is not None:
            try:
                return self._token_provider.token(("storage:read",))
            except Exception:  # noqa: BLE001
                return ""
        return ""

    # -- helpers -------------------------------------------------------------

    def _call(
        self,
        method: str,
        path: str,
        payload: dict[str, object] | None = None,
        scope: str = "storage:read",
        provider: IServiceTokenProvider | None = None,
    ) -> tuple[int, object]:
        """Llamada al contrato de storage, con puente al modelo nuevo `persons`.

        Mientras osap-storage no exponga `/persons`, las rutas `/composers` funcionan; cuando
        las retire, las mismas rutas con `/persons` responden. Se intenta la ruta actual y, si
        no existe (400/404/405), se reintenta la variante `persons`.
        """
        status, doc = self._perform(method, path, payload, scope, provider)
        if status in (400, 404, 405) and "/composers" in path:
            alternative = path.replace("/composers", "/persons")
            if alternative != path:
                return self._perform(method, alternative, payload, scope, provider)
        return status, doc

    def _call_persons_first(
        self,
        method: str,
        path: str,
        payload: dict[str, object] | None = None,
        scope: str = "storage:read",
        provider: IServiceTokenProvider | None = None,
    ) -> tuple[int, object]:
        """Intenta primero la ruta nueva (`persons`) y cae a la antigua (`composers`)."""
        status, doc = self._perform(method, path, payload, scope, provider)
        if status in (400, 404, 405) and "/persons" in path:
            alternative = path.replace("/persons", "/composers")
            if alternative != path:
                return self._perform(method, alternative, payload, scope, provider)
        return status, doc

    def _perform(
        self,
        method: str,
        path: str,
        payload: dict[str, object] | None,
        scope: str,
        provider: IServiceTokenProvider | None,
    ) -> tuple[int, object]:
        url = self._base_url + path
        data = json.dumps(payload).encode("utf-8") if payload is not None else None
        headers: dict[str, str] = {
            "User-Agent": _USER_AGENT,
            "Accept": "application/json",
            "Content-Type": "application/json",
        }
        effective = provider if provider is not None else self._token_provider
        if effective is not None:
            try:
                headers["Authorization"] = f"Bearer {effective.token((scope,))}"
            except Exception as exc:  # noqa: BLE001
                # Si no se puede obtener el token (p. ej. dev contra storage remoto sin
                # auth accesible), se llama a storage sin autenticación: sus endpoints de
                # lectura son públicos y así el modo desarrollo puede leer.
                _LOGGER.warning("No hay token de servicio %s; llamando a storage sin auth: %s", scope, exc)
        request = urllib.request.Request(url, data=data, method=method, headers=headers)
        try:
            with urllib.request.urlopen(request, timeout=self._timeout) as response:  # noqa: S310 (storage contract)
                raw = response.read()
                try:
                    doc: object = json.loads(raw) if raw else {}
                except json.JSONDecodeError:
                    doc = {}
                return response.status, doc
        except urllib.error.HTTPError as exc:
            # Se conserva el cuerpo de error de storage (`detail` estructurado) para que
            # osap-api pueda propagar el código exacto (409/503) sin inventar un 403.
            raw = b""
            try:
                raw = exc.read()
            except Exception:  # noqa: BLE001
                raw = b""
            try:
                error_doc: object = json.loads(raw) if raw else {}
            except json.JSONDecodeError:
                error_doc = {}
            return exc.code, error_doc
        except Exception as exc:
            raise StorageComposerError(str(exc)) from exc


def _q(value: str) -> str:
    return urllib.parse.quote(value)


def _with_role_names(doc: dict[str, object]) -> dict[str, object]:
    """Añade `roles` (nombres) a cada item a partir de `role_ids`/`roles` que dé storage."""
    result = dict(doc)
    items = doc.get("items")
    if not isinstance(items, list):
        return result
    annotated: list[object] = []
    for item in items:
        if not isinstance(item, dict):
            annotated.append(item)
            continue
        entry = dict(item)
        existing = entry.get("roles")
        if isinstance(existing, list) and existing:
            entry["roles"] = [str(r) for r in existing]
        else:
            ids = entry.get("role_ids")
            entry["roles"] = role_names(ids if isinstance(ids, list) else [])
        annotated.append(entry)
    result["items"] = annotated
    return result



def _as_int(value: object) -> int:
    if isinstance(value, bool):
        return int(value)
    if isinstance(value, (int, float)):
        return int(value)
    if isinstance(value, str):
        try:
            return int(value)
        except ValueError:
            return 0
    return 0


def _as_str(value: object) -> str:
    return str(value) if value is not None else ""
