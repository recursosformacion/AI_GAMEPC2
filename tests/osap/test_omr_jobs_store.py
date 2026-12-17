"""Pruebas unitarias de cuotas OMR (Admin ilimitado, 1/día gratis + bonus, 5/día suscriptor)."""

from __future__ import annotations

from typing import TYPE_CHECKING

from src.osap.infrastructure.omr_jobs_store import OmrJobsStore

if TYPE_CHECKING:
    from pathlib import Path


def test_omr_quota_admin_free_bonus_and_subscriber(tmp_path: Path) -> None:
    store = OmrJobsStore(db_path=tmp_path / "omr.db")

    # Admin: sin limitaciones nunca
    adm = store.quota_status(user_id="admin-1", is_admin=True, is_subscriber=False)
    assert adm.unlimited is True
    assert adm.allowed is True

    # Usuario gratuito: 1/día
    q0 = store.quota_status(user_id="u1", is_admin=False, is_subscriber=False)
    assert q0.daily_limit == 1
    assert q0.allowed is True

    q1 = store.consume_quota(user_id="u1", is_admin=False, is_subscriber=False, job_id="j1")
    assert q1.used_today == 1
    assert q1.remaining == 0
    assert q1.allowed is False

    # Al aceptar una publicación, recibe +1 crédito bonus
    assert store.grant_bonus_credit("u1", 1) == 1
    q2 = store.quota_status(user_id="u1", is_admin=False, is_subscriber=False)
    assert q2.bonus_credits == 1
    assert q2.allowed is True
    q3 = store.consume_quota(user_id="u1", is_admin=False, is_subscriber=False, job_id="j2")
    assert q3.bonus_credits == 0
    assert q3.allowed is False

    # Anónimo por IP: 1 conversión/descarga al día, al segundo bloquea
    anon0 = store.quota_status(user_id=None, client_ip="1.2.3.4", is_admin=False, is_subscriber=False)
    assert anon0.daily_limit == 1
    assert anon0.allowed is True
    anon1 = store.consume_quota(
        user_id=None, client_ip="1.2.3.4", is_admin=False, is_subscriber=False, job_id="j0"
    )
    assert anon1.used_today == 1
    assert anon1.allowed is False

    # Usuario suscrito: 5/día
    qs = store.quota_status(user_id="sub-1", is_admin=False, is_subscriber=True)
    assert qs.daily_limit == 5
    assert qs.remaining == 5
    assert qs.allowed is True
