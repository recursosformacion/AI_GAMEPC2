"""Test de regresión: OIDC state compartido entre dos workers de uvicorn vía disco."""

from __future__ import annotations

from typing import TYPE_CHECKING

from src.osap.api.platform import PlatformApi
from src.osap.bootstrap.container import Container

if TYPE_CHECKING:
    from pathlib import Path


class _FakeOidcClient:
    def configured(self) -> bool:
        return True

    def generate_pkce(self) -> tuple[str, str]:
        return "verifier-123", "challenge-123"

    def generate_state(self) -> str:
        return "state-worker-a"

    def build_authorize_url(self, state: str, nonce: str, challenge: str) -> str:
        return f"https://auth.example/authorize?state={state}&nonce={nonce}&c={challenge}"

    def exchange_code(self, code: str, verifier: str) -> dict[str, str]:
        assert code == "code-ok"
        assert verifier == "verifier-123"
        return {"access_token": "acc-1", "refresh_token": "ref-1"}

    def spa_callback_url(self, access: str, refresh: str) -> str:
        return f"https://app.example/callback#access={access}&refresh={refresh}"


def test_oidc_callback_on_second_worker_reads_state_from_disk(
    tmp_path: Path, monkeypatch: object
) -> None:
    state_file = tmp_path / "oidc_pending.json"
    monkeypatch.setenv("OSAP_OIDC_STATE_FILE", str(state_file))  # type: ignore[attr-defined]

    c1 = Container()
    c1._oidc_client = _FakeOidcClient()  # type: ignore[assignment]
    worker_a = PlatformApi(c1)

    c2 = Container()
    c2._oidc_client = _FakeOidcClient()  # type: ignore[assignment]
    worker_b = PlatformApi(c2)

    # Worker A inicia el flujo OIDC y persiste el state en disco.
    started = worker_a.oidc_start()
    assert "state-worker-a" in str(started["authorize_url"])

    # Worker B (sin el state en su dict en memoria) recibe el callback y debe resolverlo.
    assert "state-worker-a" not in worker_b._oidc_pending
    redirect_url = worker_b.oidc_callback("code-ok", "state-worker-a")
    assert redirect_url == "https://app.example/callback#access=acc-1&refresh=ref-1"
