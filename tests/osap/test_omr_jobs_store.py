"""Pruebas unitarias de cuotas OMR (acceso libre hasta el 22, 1/3/10 después, reembolso en fallo/cancelación)."""

from __future__ import annotations

from typing import TYPE_CHECKING

from src.osap.infrastructure.omr_jobs_store import OmrJobsStore

if TYPE_CHECKING:
    from pathlib import Path


def test_omr_quota_promo_limits_and_refund(tmp_path: Path) -> None:
    store = OmrJobsStore(db_path=tmp_path / "omr.db", free_promo_until="2026-12-31")

    # Durante el periodo promocional (<= 2026-12-31): hasta 10 conversiones/día para todos
    promo = store.quota_status(
        user_id=None, client_ip="1.2.3.4", is_admin=False, is_subscriber=False, today_utc="2026-12-23"
    )
    assert promo.unlimited is False
    assert promo.daily_limit == 10
    assert promo.remaining == 10
    assert promo.allowed is True
    assert promo.promo_free_until == "2026-12-31"

    # A partir del 01/01/2027: 1 anónimo (sin grabar) / 3 registrado / 10 suscriptor / Admin ilimitado
    after = "2027-01-01"

    adm = store.quota_status(user_id="admin-1", is_admin=True, is_subscriber=False, today_utc=after)
    assert adm.unlimited is True
    assert adm.allowed is True

    # Anónimo por IP: 1/día
    anon0 = store.quota_status(user_id=None, client_ip="1.2.3.4", is_admin=False, is_subscriber=False, today_utc=after)
    assert anon0.daily_limit == 1
    assert anon0.allowed is True
    store.create_job(job_id="ja1", user_id=None, source_kind="user_upload", filename="a.pdf", pages_spec=None)
    anon1 = store.consume_quota(
        user_id=None, client_ip="1.2.3.4", is_admin=False, is_subscriber=False, job_id="ja1", today_utc=after
    )
    assert anon1.used_today == 1
    assert anon1.allowed is False

    # Si falla o se cancela, NO cuenta (se reembolsa automáticamente)
    store.update_job("ja1", status="cancelled", error_message="Cancelada")
    anon_refunded = store.quota_status(
        user_id=None, client_ip="1.2.3.4", is_admin=False, is_subscriber=False, today_utc=after
    )
    assert anon_refunded.used_today == 0
    assert anon_refunded.allowed is True

    # Usuario registrado gratuito: 3/día + créditos bonus
    u0 = store.quota_status(user_id="u1", is_admin=False, is_subscriber=False, today_utc=after)
    assert u0.daily_limit == 3
    for idx in range(3):
        jid = f"ju{idx}"
        store.create_job(job_id=jid, user_id="u1", source_kind="user_upload", filename="b.pdf", pages_spec=None)
        store.consume_quota(user_id="u1", is_admin=False, is_subscriber=False, job_id=jid, today_utc=after)
    u3 = store.quota_status(user_id="u1", is_admin=False, is_subscriber=False, today_utc=after)
    assert u3.used_today == 3
    assert u3.allowed is False

    # Si uno de esos 3 falló, recupera su hueco
    store.update_job("ju2", status="failed", error_message="Error OMR")
    u_after_fail = store.quota_status(user_id="u1", is_admin=False, is_subscriber=False, today_utc=after)
    assert u_after_fail.used_today == 2
    assert u_after_fail.allowed is True

    # Bonus +1 crédito
    assert store.grant_bonus_credit("u1", 1) == 1
    assert store.quota_status(user_id="u1", is_admin=False, is_subscriber=False, today_utc=after).bonus_credits == 1

    # Usuario suscrito: 10/día
    qs = store.quota_status(user_id="sub-1", is_admin=False, is_subscriber=True, today_utc=after)
    assert qs.daily_limit == 10
    assert qs.remaining == 10
    assert qs.allowed is True
