#!/usr/bin/env python
"""Propaga metadatos enriquecidos de `osap_storage.works` a `osap_api.index_works`.

Rellena únicamente campos vacíos/NULL en `index_works` para obras de fuentes abiertas
(`bne`, `bne_bdh`, `thesession`, `archive_org`, `mdc_cat`, `openscore`, `mutopia_ly`,
`humdrum`, `crim_choral`, `jrp_choral`) sin modificar nunca `id`, `public_id` ni `slug`:
  1. `instrumentation` desde `osap_storage.works.works_instrumentation`.
  2. `year` desde `osap_storage.works.works_year`.
  3. `person_id` y `composer_name` desde `works_person_roles` (rol 1) + `persons`
     cuando `index_works.person_id IS NULL`.

Uso:
    python script/sync_open_works_metadata_to_index.py --db-api osap_api --db-omr osap_storage
"""

from __future__ import annotations

import argparse
import os
import sys
import tomllib
from pathlib import Path
from typing import Any

import pymysql

ROOT = Path(__file__).resolve().parent.parent

OPEN_PROVIDERS = (
    "bne",
    "bne_bdh",
    "thesession",
    "archive_org",
    "mdc_cat",
    "openscore",
    "mutopia_ly",
    "humdrum",
    "crim_choral",
    "jrp_choral",
)


def _load_default_db() -> dict[str, Any]:
    toml_path = ROOT / "osap.toml"
    if toml_path.exists():
        try:
            db = tomllib.loads(toml_path.read_text(encoding="utf-8")).get("db")
            if isinstance(db, dict):
                return db
        except Exception:
            pass
    return {}


def main() -> int:
    if sys.stdout and hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    defaults = _load_default_db()
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--db-host", default=os.environ.get("OSAP_INDEX_DB_HOST") or defaults.get("host", "127.0.0.1"))
    ap.add_argument("--db-port", type=int, default=int(defaults.get("port", 3306)))
    ap.add_argument("--db-user", default=os.environ.get("OSAP_INDEX_DB_USER") or defaults.get("user", "osap2027"))
    ap.add_argument("--db-password", default=os.environ.get("OSAP_INDEX_DB_PASSWORD") or defaults.get("password", ""))
    ap.add_argument("--db-api", default=os.environ.get("OSAP_INDEX_DB_API") or defaults.get("name", "osap_api"))
    ap.add_argument("--db-omr", default=os.environ.get("OSAP_INDEX_DB_OMR", "osap_storage"))
    args = ap.parse_args()

    conn = pymysql.connect(
        host=args.db_host,
        port=args.db_port,
        user=args.db_user,
        password=args.db_password,
        database=args.db_api,
        charset="utf8mb4",
        autocommit=True,
    )
    providers_sql = ", ".join(f"'{p}'" for p in OPEN_PROVIDERS)
    try:
        with conn.cursor() as cur:
            cur.execute(
                f"UPDATE `{args.db_api}`.index_works iw "
                f"JOIN `{args.db_api}`.index_representations ir ON ir.work_id = iw.id "
                f"JOIN `{args.db_omr}`.works w ON w.id = CAST(ir.source_rep_id AS UNSIGNED) "
                "SET iw.instrumentation = COALESCE(NULLIF(iw.instrumentation, ''), w.works_instrumentation), "
                "    iw.year = COALESCE(iw.year, w.works_year) "
                f"WHERE ir.provider IN ({providers_sql}) "
                "  AND ir.source_rep_id REGEXP '^[0-9]+$' "
                "  AND (((iw.instrumentation IS NULL OR iw.instrumentation = '') "
                "        AND w.works_instrumentation IS NOT NULL AND w.works_instrumentation != '') "
                "       OR (iw.year IS NULL AND w.works_year IS NOT NULL))"
            )
            print(f"index_works (instrumentation/year) actualizadas: {cur.rowcount:,}", flush=True)

            cur.execute(
                f"UPDATE IGNORE `{args.db_api}`.index_works iw "
                f"JOIN `{args.db_api}`.index_representations ir ON ir.work_id = iw.id "
                f"JOIN `{args.db_omr}`.works_person_roles wpr "
                "  ON wpr.works_person_roles_work_id = CAST(ir.source_rep_id AS UNSIGNED) "
                "  AND wpr.works_person_roles_role_id = 1 "
                f"JOIN `{args.db_omr}`.persons p ON p.persons_id = wpr.works_person_roles_person_id "
                "SET iw.person_id = p.persons_id, "
                "    iw.composer_name = LEFT(p.persons_name, 255) "
                f"WHERE ir.provider IN ({providers_sql}) "
                "  AND ir.source_rep_id REGEXP '^[0-9]+$' "
                "  AND iw.person_id IS NULL "
                "  AND p.persons_visible = 1"
            )
            print(f"index_works (person_id/composer_name) enlazadas: {cur.rowcount:,}", flush=True)
    finally:
        conn.close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
