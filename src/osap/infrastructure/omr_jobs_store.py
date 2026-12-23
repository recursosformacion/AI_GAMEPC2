"""Almacén SQLite de jobs OMR, cuotas diarias (1/3/10 y Admin ilimitado) y créditos bonus."""

from __future__ import annotations

import json
import os
import sqlite3
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

ANON_DAILY_LIMIT = 1
FREE_DAILY_LIMIT = 3
SUBSCRIBER_DAILY_LIMIT = 10
PROMO_DAILY_LIMIT = 10
DEFAULT_FREE_PROMO_UNTIL = "2026-12-31"


@dataclass(frozen=True)
class OmrQuotaStatus:
    user_id: str | None
    is_admin: bool
    is_subscriber: bool
    unlimited: bool
    daily_limit: int
    used_today: int
    bonus_credits: int
    remaining: int
    allowed: bool
    promo_free_until: str | None = None

    def to_dict(self) -> dict[str, Any]:
        return {
            "user_id": self.user_id,
            "is_admin": self.is_admin,
            "is_subscriber": self.is_subscriber,
            "unlimited": self.unlimited,
            "daily_limit": self.daily_limit,
            "used_today": self.used_today,
            "bonus_credits": self.bonus_credits,
            "remaining": self.remaining,
            "allowed": self.allowed,
            "promo_free_until": self.promo_free_until,
        }


def _utc_now() -> str:
    return datetime.now(UTC).isoformat()


def _utc_day() -> str:
    return datetime.now(UTC).strftime("%Y-%m-%d")


class OmrJobsStore:
    """Persistencia ligera para jobs de conversión OMR y control de cuotas."""

    def __init__(
        self,
        db_path: Path | None = None,
        *,
        free_promo_until: str | None = None,
    ) -> None:
        env_path = os.getenv("OSAP_OMR_DB_PATH")
        self.db_path = db_path or (Path(env_path) if env_path else Path("data/omr_jobs.db"))
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        env_promo = os.getenv("OSAP_OMR_FREE_UNTIL")
        self.free_promo_until = (
            free_promo_until
            if free_promo_until is not None
            else (env_promo if env_promo is not None else DEFAULT_FREE_PROMO_UNTIL)
        )
        self._init_schema()

    def _connect(self) -> sqlite3.Connection:
        conn = sqlite3.connect(self.db_path)
        conn.row_factory = sqlite3.Row
        return conn

    def _init_schema(self) -> None:
        with self._connect() as conn:
            conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS omr_jobs (
                    id TEXT PRIMARY KEY,
                    user_id TEXT,
                    source_kind TEXT NOT NULL,
                    work_id TEXT,
                    representation_id TEXT,
                    filename TEXT NOT NULL,
                    pages_spec TEXT,
                    publish_pdf_allowed INTEGER NOT NULL DEFAULT 0,
                    status TEXT NOT NULL DEFAULT 'queued',
                    pages_total INTEGER NOT NULL DEFAULT 0,
                    pages_done INTEGER NOT NULL DEFAULT 0,
                    estimated_seconds INTEGER NOT NULL DEFAULT 0,
                    summary_json TEXT,
                    error_message TEXT,
                    created_at TEXT NOT NULL,
                    finished_at TEXT
                );
                CREATE INDEX IF NOT EXISTS idx_omr_jobs_user ON omr_jobs(user_id, created_at DESC);

                CREATE TABLE IF NOT EXISTS omr_credits (
                    user_id TEXT PRIMARY KEY,
                    bonus_credits INTEGER NOT NULL DEFAULT 0,
                    updated_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS omr_usage (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    user_id TEXT NOT NULL,
                    job_id TEXT NOT NULL,
                    used_bonus INTEGER NOT NULL DEFAULT 0,
                    day_utc TEXT NOT NULL,
                    created_at TEXT NOT NULL
                );
                CREATE INDEX IF NOT EXISTS idx_omr_usage_user_day ON omr_usage(user_id, day_utc);
                """
            )

    def quota_status(
        self,
        *,
        user_id: str | None,
        client_ip: str | None = None,
        is_admin: bool,
        is_subscriber: bool,
        today_utc: str | None = None,
    ) -> OmrQuotaStatus:
        day = today_utc or _utc_day()
        if is_admin:
            return OmrQuotaStatus(
                user_id=user_id,
                is_admin=True,
                is_subscriber=True,
                unlimited=True,
                daily_limit=999999,
                used_today=0,
                bonus_credits=0,
                remaining=999999,
                allowed=True,
            )
        in_promo = bool(self.free_promo_until and day <= self.free_promo_until)
        # Durante la promo (hasta fin de año): hasta 10/día para todos (visitantes y registrados).
        # Después: Anónimo 1/día | Registrado 3/día | Suscriptor 10/día | Admin ilimitado.
        effective_key = user_id or (f"anon:{client_ip}" if client_ip else "anon:unknown")
        is_anon = user_id is None
        base_limit = (
            ANON_DAILY_LIMIT
            if is_anon
            else (SUBSCRIBER_DAILY_LIMIT if is_subscriber else FREE_DAILY_LIMIT)
        )
        daily_limit = max(PROMO_DAILY_LIMIT, base_limit) if in_promo else base_limit
        with self._connect() as conn:
            row_used = conn.execute(
                "SELECT COUNT(*) AS cnt FROM omr_usage WHERE user_id = ? AND day_utc = ? AND used_bonus = 0",
                (effective_key, day),
            ).fetchone()
            used_today = int(row_used["cnt"]) if row_used else 0
            bonus = 0
            if not is_anon:
                row_bonus = conn.execute(
                    "SELECT bonus_credits FROM omr_credits WHERE user_id = ?",
                    (effective_key,),
                ).fetchone()
                bonus = int(row_bonus["bonus_credits"]) if row_bonus else 0

        daily_left = max(0, daily_limit - used_today)
        remaining = daily_left + max(0, bonus)
        return OmrQuotaStatus(
            user_id=user_id,
            is_admin=False,
            is_subscriber=is_subscriber and not is_anon,
            unlimited=False,
            daily_limit=daily_limit,
            used_today=used_today,
            bonus_credits=bonus,
            remaining=remaining,
            allowed=remaining > 0,
            promo_free_until=self.free_promo_until if in_promo else None,
        )

    def consume_quota(
        self,
        *,
        user_id: str | None,
        client_ip: str | None = None,
        is_admin: bool,
        is_subscriber: bool,
        job_id: str,
        today_utc: str | None = None,
    ) -> OmrQuotaStatus:
        day = today_utc or _utc_day()
        status = self.quota_status(
            user_id=user_id,
            client_ip=client_ip,
            is_admin=is_admin,
            is_subscriber=is_subscriber,
            today_utc=day,
        )
        if status.unlimited or not status.allowed:
            return status

        effective_key = user_id or (f"anon:{client_ip}" if client_ip else "anon:unknown")
        use_bonus = (user_id is not None) and (status.used_today >= status.daily_limit)
        now = _utc_now()
        with self._connect() as conn:
            if use_bonus:
                conn.execute(
                    "UPDATE omr_credits SET bonus_credits = MAX(0, bonus_credits - 1), "
                    "updated_at = ? WHERE user_id = ?",
                    (now, effective_key),
                )
            conn.execute(
                "INSERT INTO omr_usage (user_id, job_id, used_bonus, day_utc, created_at) VALUES (?, ?, ?, ?, ?)",
                (effective_key, job_id, 1 if use_bonus else 0, day, now),
            )
        return self.quota_status(
            user_id=user_id,
            client_ip=client_ip,
            is_admin=is_admin,
            is_subscriber=is_subscriber,
            today_utc=day,
        )

    def refund_quota(self, job_id: str) -> bool:
        """Devuelve la cuota consumida por un job que falló o fue cancelado sin terminar."""
        now = _utc_now()
        with self._connect() as conn:
            row = conn.execute(
                "SELECT id, user_id, used_bonus FROM omr_usage WHERE job_id = ?",
                (job_id,),
            ).fetchone()
            if row is None:
                return False
            conn.execute("DELETE FROM omr_usage WHERE id = ?", (row["id"],))
            if int(row["used_bonus"]) == 1:
                conn.execute(
                    """
                    INSERT INTO omr_credits (user_id, bonus_credits, updated_at)
                    VALUES (?, 1, ?)
                    ON CONFLICT(user_id) DO UPDATE SET
                        bonus_credits = bonus_credits + 1,
                        updated_at = excluded.updated_at
                    """,
                    (row["user_id"], now),
                )
            return True

    def grant_bonus_credit(self, user_id: str, amount: int = 1) -> int:
        now = _utc_now()
        with self._connect() as conn:
            conn.execute(
                """
                INSERT INTO omr_credits (user_id, bonus_credits, updated_at)
                VALUES (?, ?, ?)
                ON CONFLICT(user_id) DO UPDATE SET
                    bonus_credits = bonus_credits + excluded.bonus_credits,
                    updated_at = excluded.updated_at
                """,
                (user_id, amount, now),
            )
            row = conn.execute("SELECT bonus_credits FROM omr_credits WHERE user_id = ?", (user_id,)).fetchone()
            return int(row["bonus_credits"]) if row else amount

    def create_job(
        self,
        *,
        job_id: str,
        user_id: str | None,
        source_kind: str,
        filename: str,
        pages_spec: str | None,
        work_id: str | None = None,
        representation_id: str | None = None,
        publish_pdf_allowed: bool = False,
        estimated_seconds: int = 0,
    ) -> dict[str, Any]:
        now = _utc_now()
        with self._connect() as conn:
            conn.execute(
                """
                INSERT INTO omr_jobs (
                    id, user_id, source_kind, work_id, representation_id, filename, pages_spec,
                    publish_pdf_allowed, status, estimated_seconds, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'queued', ?, ?)
                """,
                (
                    job_id,
                    user_id,
                    source_kind,
                    work_id,
                    representation_id,
                    filename,
                    pages_spec,
                    1 if publish_pdf_allowed else 0,
                    estimated_seconds,
                    now,
                ),
            )
        return self.get_job(job_id) or {"job_id": job_id, "status": "queued"}

    def update_job(
        self,
        job_id: str,
        *,
        status: str,
        pages_total: int = 0,
        pages_done: int = 0,
        summary: dict[str, Any] | None = None,
        error_message: str | None = None,
    ) -> dict[str, Any] | None:
        finished_at = _utc_now() if status in ("ready", "failed", "cancelled") else None
        if status in ("failed", "cancelled"):
            self.refund_quota(job_id)
        with self._connect() as conn:
            conn.execute(
                """
                UPDATE omr_jobs
                SET status = ?,
                    pages_total = ?,
                    pages_done = ?,
                    summary_json = COALESCE(?, summary_json),
                    error_message = ?,
                    finished_at = COALESCE(finished_at, ?)
                WHERE id = ?
                """,
                (
                    status,
                    pages_total,
                    pages_done,
                    json.dumps(summary, ensure_ascii=False) if summary is not None else None,
                    error_message,
                    finished_at,
                    job_id,
                ),
            )
        return self.get_job(job_id)

    def _row_to_dict(self, row: sqlite3.Row) -> dict[str, Any]:
        summary_raw = row["summary_json"]
        summary = json.loads(summary_raw) if summary_raw else None
        return {
            "job_id": row["id"],
            "user_id": row["user_id"],
            "source_kind": row["source_kind"],
            "work_id": row["work_id"],
            "representation_id": row["representation_id"],
            "filename": row["filename"],
            "pages_spec": row["pages_spec"],
            "publish_pdf_allowed": bool(row["publish_pdf_allowed"]),
            "status": row["status"],
            "pages_total": int(row["pages_total"]),
            "pages_done": int(row["pages_done"]),
            "estimated_seconds": int(row["estimated_seconds"]),
            "summary": summary,
            "error": row["error_message"],
            "created_at": row["created_at"],
            "finished_at": row["finished_at"],
        }

    def get_job(self, job_id: str) -> dict[str, Any] | None:
        with self._connect() as conn:
            row = conn.execute("SELECT * FROM omr_jobs WHERE id = ?", (job_id,)).fetchone()
            return self._row_to_dict(row) if row else None

    def delete_job(self, job_id: str) -> bool:
        with self._connect() as conn:
            cur = conn.execute("DELETE FROM omr_jobs WHERE id = ?", (job_id,))
            conn.commit()
            return cur.rowcount > 0

    def list_jobs(
        self,
        *,
        user_id: str | None,
        is_admin: bool,
        limit: int = 20,
        include_all: bool = False,
    ) -> list[dict[str, Any]]:
        """Devuelve solo las conversiones del propio usuario (privacidad estricta, también para admin).

        Solo si `is_admin and include_all` devuelve el listado global de administración.
        """
        with self._connect() as conn:
            if is_admin and include_all:
                rows = conn.execute(
                    "SELECT * FROM omr_jobs ORDER BY created_at DESC LIMIT ?",
                    (limit,),
                ).fetchall()
            elif user_id:
                rows = conn.execute(
                    "SELECT * FROM omr_jobs WHERE user_id = ? ORDER BY created_at DESC LIMIT ?",
                    (user_id, limit),
                ).fetchall()
            else:
                return []
            return [self._row_to_dict(r) for r in rows]
