#!/usr/bin/env python
"""Recalcula y guarda las cifras públicas del catálogo en `osap_api.app_config`.

Calcula los totales reales de obras, representaciones y compositores visibles y los
persiste bajo la clave `catalog_public_stats` en `app_config` (JSON). Así la API y el
frontend sirven cifras siempre actualizadas en O(1) sin ejecutar `COUNT(*)` por petición.

Se invoca automáticamente al final de `script/sync_index.py`, y también puede lanzarse
manualmente tras cualquier importación o lote de resolución de personas.

Uso:
    python script/refresh_catalog_stats.py
    python script/refresh_catalog_stats.py --db-api osap_api --db-omr osap_storage --db-user U
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import tomllib
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import pymysql
from pymysql.cursors import DictCursor

ROOT = Path(__file__).resolve().parent.parent
APP_CONFIG_KEY = "catalog_public_stats"


def _load_default_db() -> dict[str, Any]:
    toml_path = ROOT / "osap.toml"
    if toml_path.exists():
        try:
            data = tomllib.loads(toml_path.read_text(encoding="utf-8"))
            db = data.get("db")
            if isinstance(db, dict):
                return db
        except Exception:
            pass
    return {}


def compute_catalog_stats(
    conn: pymysql.Connection,
    *,
    db_api: str,
    db_omr: str | None = None,
) -> dict[str, Any]:
    """Ejecuta los conteos de catálogo y devuelve el diccionario de métricas."""
    stats: dict[str, Any] = {
        "works_indexed": 0,
        "works_cataloged": 0,
        "representations_total": 0,
        "composers_visible": 0,
        "composers_with_works": 0,
        "updated_at": datetime.now(UTC).isoformat(),
    }
    with conn.cursor(DictCursor) as cur:
        cur.execute(f"SELECT COUNT(*) AS n FROM `{db_api}`.index_works")
        row = cur.fetchone()
        stats["works_indexed"] = int(row["n"]) if row else 0

        cur.execute(f"SELECT COUNT(*) AS n FROM `{db_api}`.index_representations")
        row = cur.fetchone()
        stats["representations_total"] = int(row["n"]) if row else 0

        if db_omr:
            try:
                cur.execute(f"SELECT COUNT(*) AS n FROM `{db_omr}`.works")
                row = cur.fetchone()
                stats["works_cataloged"] = int(row["n"]) if row else stats["works_indexed"]

                cur.execute(
                    f"SELECT COUNT(*) AS n FROM `{db_omr}`.persons WHERE persons_visible = 1"
                )
                row = cur.fetchone()
                stats["composers_visible"] = int(row["n"]) if row else 0

                cur.execute(
                    f"SELECT COUNT(DISTINCT p.persons_id) AS n "
                    f"FROM `{db_omr}`.persons p "
                    f"JOIN `{db_omr}`.works_person_roles r "
                    f"ON r.works_person_roles_person_id = p.persons_id "
                    f"WHERE p.persons_visible = 1 AND r.works_person_roles_role_id = 1"
                )
                row = cur.fetchone()
                stats["composers_with_works"] = int(row["n"]) if row else 0
            except Exception as exc:
                print(f"  aviso leyendo {db_omr}: {exc}", flush=True)
                stats["works_cataloged"] = stats["works_indexed"]
        else:
            stats["works_cataloged"] = stats["works_indexed"]
    return stats


def persist_catalog_stats(
    conn: pymysql.Connection,
    stats: dict[str, Any],
    *,
    db_api: str,
) -> None:
    """Guarda el JSON en `{db_api}.app_config` bajo `catalog_public_stats`."""
    payload = json.dumps(stats, ensure_ascii=False, separators=(",", ":"))
    now = datetime.now(UTC).strftime("%Y-%m-%d %H:%M:%S")
    with conn.cursor() as cur:
        cur.execute(
            f"INSERT INTO `{db_api}`.app_config (`key`, value, updated_at) "
            "VALUES (%s, %s, %s) "
            "ON DUPLICATE KEY UPDATE value = VALUES(value), updated_at = VALUES(updated_at)",
            (APP_CONFIG_KEY, payload, now),
        )


def refresh_catalog_stats(
    conn: pymysql.Connection,
    *,
    db_api: str,
    db_omr: str | None = None,
) -> dict[str, Any]:
    stats = compute_catalog_stats(conn, db_api=db_api, db_omr=db_omr)
    persist_catalog_stats(conn, stats, db_api=db_api)
    return stats


def main() -> int:
    if sys.stdout and hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    defaults = _load_default_db()
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--db-host", default=os.environ.get("OSAP_INDEX_DB_HOST") or defaults.get("host", "127.0.0.1"))
    parser.add_argument("--db-port", type=int, default=int(defaults.get("port", 3306)))
    parser.add_argument("--db-user", default=os.environ.get("OSAP_INDEX_DB_USER") or defaults.get("user", "osap2027"))
    parser.add_argument(
        "--db-password",
        default=os.environ.get("OSAP_INDEX_DB_PASSWORD") or defaults.get("password", ""),
    )
    parser.add_argument("--db-api", default=os.environ.get("OSAP_INDEX_DB_API") or defaults.get("name", "osap_api"))
    parser.add_argument("--db-omr", default=os.environ.get("OSAP_INDEX_DB_OMR", "osap_storage"))
    args = parser.parse_args()

    conn = pymysql.connect(
        host=args.db_host,
        port=args.db_port,
        user=args.db_user,
        password=args.db_password,
        database=args.db_api,
        charset="utf8mb4",
        cursorclass=DictCursor,
        autocommit=True,
    )
    try:
        stats = refresh_catalog_stats(conn, db_api=args.db_api, db_omr=args.db_omr)
        print(f"catalog_public_stats actualizado en {args.db_api}.app_config:", flush=True)
        print(json.dumps(stats, ensure_ascii=False, indent=2), flush=True)
    finally:
        conn.close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
