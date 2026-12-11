"""PlatformApi: mixin de system/admin/auth (F5.4)."""

import contextlib
import json
import re
import secrets
import time
from datetime import UTC, datetime

from src.osap.api.contracts import (
    CatalogPublicStatsResponse,
    SystemStatisticsResponse,
    SystemVersionResponse,
)
from src.osap.api.platform import _support as _support
from src.osap.api.platform.core import PlatformApiCore
from src.osap.domain.votes import (
    ForbiddenError,
)

VERSION = "3.1"


















class SystemMixin(PlatformApiCore):
    def storage_web(self, token: str | None, section: str | None = None) -> dict[str, str]:
        self._require_admin(token)
        base = (self._container.storage_web_base() or self.composers().storage_base_url()).rstrip("/")
        if self._container.dev_auth_bypass():
            service_token = secrets.token_urlsafe(16)
        else:
            service_token = self.composers().storage_admin_token()
        next_path = "/admin"
        # Conservar los deep links funcionales; las credenciales viajan solo en el POST.
        if section == "composers":
            next_path = "/admin/maestros"
        elif section == "works":
            next_path = "/admin/obras"
        elif section == "representations":
            next_path = "/admin/representations"
        elif section == "work-persons":
            next_path = "/admin/work-persons"
        elif section == "tables":
            next_path = "/admin?tab=tables"
        elif section == "mantenimiento":
            next_path = "/admin/mantenimiento"
        elif section == "multimantenimiento":
            next_path = "/admin/"
        elif section and section.startswith("table:"):
            name = section[len("table:") :]
            if re.fullmatch(r"[a-z][a-z0-9_]*", name):
                next_path = f"/admin/t/{name}"
        return {"url": f"{base}/admin/session", "token": service_token, "next": next_path}
    def support_web(self, token: str | None, section: str | None = None) -> dict[str, str]:
        """Datos para iniciar una sesión POST en la capa web de osap-support."""
        self._require_admin(token)
        client = self._container.support_admin_recognitions()
        service_token = client.admin_token()
        routes = {
            None: "/api/v1/admin/web/recognitions",
            "recognitions": "/api/v1/admin/web/recognitions",
        }
        next_path = routes.get(section or "recognitions")
        if next_path is None:
            raise ValueError(f"sección no soportada: {section}")
        base = (self._container.support_web_base() or client.base_url).rstrip("/")
        return {
            "url": f"{base}/api/v1/admin/web/session",
            "token": service_token,
            "next": "./recognitions",
        }
    def ads_web(self, token: str | None) -> dict[str, str]:
        """Datos para iniciar una sesión admin en ai_publicidad mediante POST."""
        self._require_admin(token)
        base = (self._container.ads_web_base() or self._container.ads_base_url() or "").rstrip("/")
        if not base:
            raise RuntimeError("publicidad no configurada")
        panel = "/p" if base.endswith("/publicidad") else "/admin"
        next_url = f"{base}{panel}"
        return {"url": f"{base}/auth/session", "token": token or "", "next": next_url}
    def admin_overview(self, token: str | None) -> dict[str, object]:
        stats = self.composer_review_stats(token)
        suggestions = self._store.suggestion_counts()
        storage = self.composers().storage_statistics()
        return {
            "composers": stats,
            "source_suggestions_pending": suggestions.get("pending", 0),
            "source_suggestions": suggestions,
            "storage": storage,
        }

    # --- mantenimiento de usuarios (façade → osap-auth; la BD es de Auth) ----

    def admin_users_list(self, token: str | None) -> object:
        self._require_admin(token)
        bearer = token or ""
        return self._auth_result(*self._container.auth_proxy().admin_users(bearer))

    def admin_user_get(self, token: str | None, user_id: str) -> object:
        self._require_admin(token)
        bearer = token or ""
        return self._auth_result(*self._container.auth_proxy().admin_user(bearer, user_id))

    def admin_user_update(
        self,
        token: str | None,
        user_id: str,
        *,
        name: str | None = None,
        nickname: str | None = None,
        phone: str | None = None,
        roles: list[str] | None = None,
        status: str | None = None,
        news_opt_in: bool | None = None,
        news_language: str | None = None,
        news_topics: list[str] | None = None,
    ) -> object:
        self._require_admin(token)
        bearer = token or ""
        payload: dict[str, object] = {}
        if name is not None:
            payload["name"] = name
        if nickname is not None:
            payload["nickname"] = nickname
        if phone is not None:
            payload["phone"] = phone
        if roles is not None:
            payload["roles"] = roles
        if status is not None:
            payload["status"] = status
        if news_opt_in is not None:
            payload["news_opt_in"] = news_opt_in
        if news_language is not None:
            payload["news_language"] = news_language
        if news_topics is not None:
            payload["news_topics"] = news_topics
        return self._auth_result(
            *self._container.auth_proxy().admin_update_user(bearer, user_id, payload)
        )

    def admin_user_set_public_consent(
        self, token: str | None, user_id: str, value: bool
    ) -> object:
        self._require_admin(token)
        bearer = token or ""
        return self._auth_result(
            *self._container.auth_proxy().admin_set_public_consent(bearer, user_id, bool(value))
        )

    def admin_entities(self, token: str | None) -> object:
        self._require_admin(token)
        return self._auth_result(*self._container.auth_proxy().admin_entities(token or ""))

    def admin_add_membership(
        self,
        token: str | None,
        user_id: str,
        entity_id: str,
        status: str,
        representative: bool,
    ) -> object:
        self._require_admin(token)
        return self._auth_result(
            *self._container.auth_proxy().admin_add_membership(
                token or "", user_id, entity_id, status, bool(representative)
            )
        )

    def admin_decide_membership(
        self, token: str | None, user_id: str, membership_id: str, action: str
    ) -> object:
        self._require_admin(token)
        return self._auth_result(
            *self._container.auth_proxy().admin_decide_membership(
                token or "", user_id, membership_id, action
            )
        )

    def admin_delete_membership(
        self, token: str | None, user_id: str, membership_id: str
    ) -> object:
        self._require_admin(token)
        return self._auth_result(
            *self._container.auth_proxy().admin_delete_membership(
                token or "", user_id, membership_id
            )
        )

    def admin_set_representative(
        self, token: str | None, entity_id: str, user_id: str
    ) -> object:
        self._require_admin(token)
        return self._auth_result(
            *self._container.auth_proxy().admin_set_representative(
                token or "", entity_id, user_id
            )
        )

    def admin_entity_create(
        self, token: str | None, payload: dict[str, object]
    ) -> object:
        self._require_admin(token)
        return self._auth_result(
            *self._container.auth_proxy().admin_create_entity(token or "", payload)
        )

    def admin_entity_update(
        self, token: str | None, entity_id: str, payload: dict[str, object]
    ) -> object:
        self._require_admin(token)
        return self._auth_result(
            *self._container.auth_proxy().admin_update_entity(
                token or "", entity_id, payload
            )
        )

    def admin_entity_add_manager(
        self, token: str | None, entity_id: str, user_id: str
    ) -> object:
        self._require_admin(token)
        return self._auth_result(
            *self._container.auth_proxy().admin_add_entity_manager(
                token or "", entity_id, user_id
            )
        )

    def admin_entity_remove_manager(
        self, token: str | None, entity_id: str, user_id: str
    ) -> object:
        self._require_admin(token)
        return self._auth_result(
            *self._container.auth_proxy().admin_remove_entity_manager(
                token or "", entity_id, user_id
            )
        )

    def admin_user_recognitions(self, token: str | None, user_id: str) -> tuple[int, object]:
        self._require_admin(token)
        return self._container.support_admin_recognitions().list_for_user(user_id)

    def admin_user_grant_recognition(
        self, token: str | None, user_id: str, project: str, recognition_type: str,
        reason: str | None = None,
    ) -> tuple[int, object]:
        self._require_admin(token)
        status, doc = self._container.support_admin_recognitions().grant(
            user_id=user_id, project=project, recognition_type=recognition_type, reason=reason
        )
        if 200 <= status < 300:
            self._notify_recognition(token, user_id, recognition_type, "granted", project)
        return status, doc

    def admin_user_revoke_recognition(
        self, token: str | None, user_id: str, recognition_id: int, reason: str | None = None
    ) -> tuple[int, object]:
        self._require_admin(token)
        recognition_type, project = self._recognition_meta(user_id, recognition_id)
        status, doc = self._container.support_admin_recognitions().revoke(
            recognition_id=recognition_id, reason=reason
        )
        if 200 <= status < 300:
            self._notify_recognition(
                token, user_id, recognition_type or "reconocimiento", "revoked", project or "omr"
            )
        return status, doc

    def _recognition_meta(self, user_id: str, recognition_id: int) -> tuple[str | None, str | None]:
        """(tipo, proyecto) del reconocimiento, para el aviso de revocación (best-effort)."""
        try:
            status, doc = self._container.support_admin_recognitions().list_for_user(user_id)
            if not (200 <= status < 300):
                return None, None
            items = doc.get("items") if isinstance(doc, dict) else doc
            if not isinstance(items, list):
                return None, None
            for item in items:
                if isinstance(item, dict) and int(item.get("id") or 0) == int(recognition_id):
                    return (
                        str(item.get("type") or item.get("recognition_type") or "") or None,
                        str(item.get("project") or "omr"),
                    )
        except Exception:  # noqa: BLE001 — el aviso es best-effort
            return None, None
        return None, None

    def _notify_recognition(
        self, token: str | None, user_id: str, recognition_type: str, action: str, project: str
    ) -> None:
        # El aviso no debe romper la operación admin.
        with contextlib.suppress(Exception):
            self._container.auth_proxy().admin_notify_recognition(
                token or "", user_id, recognition_type, action, project
            )

    def admin_user_delete(self, token: str | None, user_id: str) -> object:
        """Baja definitiva: osap-auth elimina/anonimiza la cuenta (irreversible)."""
        self._require_admin(token)
        bearer = token or ""
        return self._auth_result(*self._container.auth_proxy().admin_delete_user(bearer, user_id))

    def health(self) -> str:
        return "ok"

    def storage_info(self) -> tuple[str, bool]:
        return self._container.storage_info()

    def mode(self) -> str:
        return self._container.mode()

    # --- bypass de desarrollo (SOLO dev; activado por OSAP_DEV_AUTH_BYPASS=1) ---

    def dev_auth_bypass(self) -> bool:
        return self._container.dev_auth_bypass()

    def dev_session(self) -> dict[str, object]:
        """Sesión admin de desarrollo. `JwtAuthenticator` en dev decodifica sin firma;
        este endpoint NUNCA debe activarse en producción (OSAP_DEV_AUTH_BYPASS)."""

        if not self._container.dev_auth_bypass():
            raise ForbiddenError("Dev auth bypass not enabled")
        import base64

        def _b64(data: bytes) -> str:
            return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")

        header = _b64(json.dumps({"alg": "none", "typ": "JWT"}).encode("utf-8"))
        payload = _b64(
            json.dumps(
                {
                    "sub": "dev-admin",
                    "token_use": "user",
                    "roles": ["user", "admin"],
                    "email_verified": True,
                    "aud": "osap-api",
                }
            ).encode("utf-8")
        )
        return {
            "access_token": f"{header}.{payload}.",
            "refresh_token": "dev-refresh-token",
            "token_type": "Bearer",
            "expires_in": 86400,
        }

    # --- OIDC (login vía osap-auth como IdP) --------------------------------

    def _load_oidc_pending(self) -> dict[str, dict[str, object]]:
        """Recupera los estados OIDC pendientes desde disco (sobreviven a reinicios)."""
        try:
            with open(self._oidc_pending_path, encoding="utf-8") as fh:
                data = json.load(fh)
            return {k: v for k, v in data.items() if isinstance(v, dict)} if isinstance(data, dict) else {}
        except (OSError, ValueError):
            return {}

    def _sync_oidc_pending_from_disk(self) -> None:
        """Sincroniza estados OIDC desde disco para compartirlos entre workers de uvicorn."""
        if not self._oidc_pending_path:
            return
        disk = self._load_oidc_pending()
        if disk:
            for k, v in disk.items():
                self._oidc_pending.setdefault(k, v)
        cutoff = datetime.now(UTC).timestamp() - 1800
        expired = [
            k
            for k, v in self._oidc_pending.items()
            if float(str(v.get("created_at") or 0)) < cutoff
        ]
        for k in expired:
            self._oidc_pending.pop(k, None)

    def _persist_oidc_pending(self) -> None:
        """Persiste los estados pendientes en disco de forma atómica (multi-worker safe)."""
        if not self._oidc_pending_path:
            return
        try:
            import os
            from pathlib import Path

            path = Path(self._oidc_pending_path)
            path.parent.mkdir(parents=True, exist_ok=True)
            tmp = path.with_name(f"{path.name}.{os.getpid()}.tmp")
            with open(tmp, "w", encoding="utf-8") as fh:
                json.dump(self._oidc_pending, fh)
            os.replace(tmp, path)
        except OSError:
            pass

    def oidc_start(self) -> dict[str, object]:
        from src.osap.infrastructure.auth.oidc_rp_client import OidcError

        oidc = self._container.oidc_client()
        if not oidc.configured():
            raise OidcError("OIDC no configurado")
        verifier, challenge = oidc.generate_pkce()
        state = oidc.generate_state()
        nonce = oidc.generate_state()
        with self._oidc_pending_lock:
            self._sync_oidc_pending_from_disk()
            self._oidc_pending[state] = {
                "verifier": verifier,
                "nonce": nonce,
                "created_at": datetime.now(UTC).timestamp(),
            }
            self._persist_oidc_pending()
        authorize_url = oidc.build_authorize_url(state, nonce, challenge)
        return {"authorize_url": authorize_url, "configured": True}

    def oidc_error_url(self, message: str) -> str:
        return self._container.oidc_client().error_callback_url(message)

    def oidc_callback(self, code: str | None, state: str | None) -> str:
        from src.osap.infrastructure.auth.oidc_rp_client import OidcError

        oidc = self._container.oidc_client()
        with self._oidc_pending_lock:
            self._sync_oidc_pending_from_disk()
            if not state or state not in self._oidc_pending:
                raise OidcError("OIDC state inválido o ausente")
            pending = self._oidc_pending.pop(state)
            self._persist_oidc_pending()
        created = float(str(pending.get("created_at") or 0))
        if datetime.now(UTC).timestamp() - created > 1800:
            raise OidcError("OIDC state caducado")
        if not code:
            raise OidcError("OIDC code ausente")
        tokens = oidc.exchange_code(code, str(pending["verifier"]))
        access = str(tokens.get("access_token") or "")
        refresh = str(tokens.get("refresh_token") or "")
        if not access:
            raise OidcError("OIDC no devolvió access_token")
        return oidc.spa_callback_url(access, refresh)

    def version(self) -> SystemVersionResponse:
        return SystemVersionResponse(version=VERSION)

    # --- repository sources (Source Catalog) --------------------------------

    def statistics(self) -> SystemStatisticsResponse:
        base = self._knowledge.base()
        return SystemStatisticsResponse(
            providers=len(self._container.catalog_manager().providers()),
            searches=len(self._searches),
            jobs=len(self._jobs),
            knowledge_observations=len(base.observations),
            knowledge_facts=len(base.facts),
            knowledge_suggestions=len(base.suggestions),
        )

    def catalog_stats(self) -> CatalogPublicStatsResponse:
        """Devuelve las cifras precalculadas de catálogo desde app_config (caché 5 min)."""
        now = time.monotonic()
        cached: tuple[float, CatalogPublicStatsResponse] | None = getattr(
            self, "_catalog_stats_cache", None
        )
        if cached is not None and (now - cached[0]) < 300.0:
            return cached[1]
        result = CatalogPublicStatsResponse()
        raw = None
        with contextlib.suppress(Exception):
            raw = self._store.get_config("catalog_public_stats")
        if raw:
            with contextlib.suppress(Exception):
                data = json.loads(raw)
                if isinstance(data, dict):
                    result = CatalogPublicStatsResponse(
                        works_indexed=int(data.get("works_indexed") or 0),
                        works_cataloged=int(data.get("works_cataloged") or 0),
                        representations_total=int(data.get("representations_total") or 0),
                        composers_visible=int(data.get("composers_visible") or 0),
                        composers_with_works=int(data.get("composers_with_works") or 0),
                        updated_at=str(data["updated_at"]) if data.get("updated_at") else None,
                    )
        self._catalog_stats_cache = (now, result)
        return result





