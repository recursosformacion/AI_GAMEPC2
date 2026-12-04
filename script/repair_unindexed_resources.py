"""Repara recursos de storage que no llegaron a `index_representations`.

No cambia IDs ni URLs públicas. Añade la representación que falta a la ficha
que ya existe en `index_works`; si no existe ficha, crea una nueva. Sirve para
los PDMX que quedaron absorbidos por la deduplicación del indexador.

Uso:
    python script/repair_unindexed_resources.py --dry-run
    python script/repair_unindexed_resources.py --apply --allow-prod
"""

from __future__ import annotations

import argparse
import json
import os
import sys
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import pymysql
from pymysql.cursors import DictCursor

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from src.osap.application.metadata_normalizer import title_key  # noqa: E402

ATTR_LABELS = {
    "ANONIMA": "Anónimo",
    "TRADICIONAL": "Tradicional",
    "DESCONOCIDO": "Desconocido",
    "VARIOS": "Varios",
    "POPULAR": "Popular",
}
DB_ARGS = dict(host="127.0.0.1", charset="utf8mb4")


def connect(db: str, user: str, password: str) -> pymysql.Connection:
    return pymysql.connect(
        database=db,
        user=user,
        password=password,
        cursorclass=DictCursor,
        autocommit=False,
        **DB_ARGS,
    )


def load_pending(storage: pymysql.Connection) -> list[dict[str, Any]]:
    with storage.cursor() as cur:
        cur.execute(
            "SELECT wr.id AS resource_id, wr.works_resources_work_id AS work_id, "
            "wr.works_resources_file_id AS file_id, wr.works_resources_type AS rtype, "
            "w.works_title AS title, w.works_catalogue AS catalogue, w.works_year AS year, "
            "w.works_instrumentation AS instrumentation, w.works_attr_type AS attr_type, "
            "(SELECT p.persons_name FROM works_person_roles r JOIN persons p "
            " ON p.persons_id=r.works_person_roles_person_id "
            " WHERE r.works_person_roles_work_id=w.id AND r.works_person_roles_role_id=1 "
            " ORDER BY r.works_person_roles_order, r.works_person_roles_id LIMIT 1) AS composer "
            "FROM works_resources wr JOIN works w ON w.id=wr.works_resources_work_id "
            "ORDER BY wr.id"
        )
        return [dict(row) for row in cur.fetchall()]


def find_work(api: pymysql.Connection, row: dict[str, Any]) -> dict[str, Any] | None:
    tk = title_key(str(row.get("title") or ""))[:255]
    composer = str(row.get("composer") or "").strip() or ATTR_LABELS.get(
        str(row.get("attr_type") or "").upper(), ""
    )
    with api.cursor() as cur:
        cur.execute(
            "SELECT id, public_id, title, composer_name FROM index_works "
            "WHERE title_key=%s AND (%s='' OR composer_name=%s) "
            "ORDER BY (SELECT COUNT(*) FROM index_representations r WHERE r.work_id=index_works.id) DESC, id "
            "LIMIT 1",
            (tk, composer, composer),
        )
        found = cur.fetchone()
        if found:
            return dict(found)
        cur.execute(
            "SELECT id, public_id, title, composer_name FROM index_works "
            "WHERE title_key=%s ORDER BY id LIMIT 1",
            (tk,),
        )
        found = cur.fetchone()
        return dict(found) if found else None


def create_work(api: pymysql.Connection, row: dict[str, Any]) -> dict[str, Any]:
    title = str(row.get("title") or "").strip()
    composer = str(row.get("composer") or "").strip() or ATTR_LABELS.get(
        str(row.get("attr_type") or "").upper(), ""
    )
    with api.cursor() as cur:
        cur.execute(
            "INSERT INTO index_works (title, title_key, composer_name, catalogue, year, "
            "instrumentation, source_count, updated_at) VALUES (%s,%s,%s,%s,%s,%s,1,NOW())",
            (
                title,
                title_key(title)[:255],
                composer or None,
                row.get("catalogue"),
                int(row["year"]) if str(row.get("year") or "").isdigit() else None,
                row.get("instrumentation"),
            ),
        )
        work_id = int(cur.lastrowid)
        public_id = f"index-{work_id}"
        cur.execute("UPDATE index_works SET public_id=%s WHERE id=%s", (public_id, work_id))
        return {"id": work_id, "public_id": public_id, "title": title, "composer_name": composer}


def filter_missing(api: pymysql.Connection, rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
    with api.cursor() as cur:
        cur.execute(
            "SELECT resource_id FROM index_representations WHERE resource_id IS NOT NULL"
        )
        indexed = {int(row["resource_id"]) for row in cur.fetchall()}
    return [row for row in rows if int(row["resource_id"]) not in indexed]


def run(apply: bool, allow_prod: bool, storage_password: str, api_password: str) -> None:
    if apply and not allow_prod:
        raise SystemExit("Para aplicar usa --apply --allow-prod")
    storage = connect("osap_storage", "osap_storage", storage_password)
    api = connect("osap_api", "osap_api", api_password)
    pending = filter_missing(api, load_pending(storage))
    results: list[dict[str, Any]] = []
    for row in pending:
        work = find_work(api, row)
        created = False
        if work is None:
            if not apply:
                results.append({**row, "action": "would_create_work", "index_work_id": None})
                continue
            work = create_work(api, row)
            created = True
        if apply:
            with api.cursor() as cur:
                cur.execute(
                    "INSERT INTO index_representations "
                    "(work_id, provider, source_rep_id, resource_id, format, download_url, "
                    " title_provider, available, quality) VALUES (%s,'omr',%s,%s,'musicxml',%s,%s,1,0) "
                    "ON DUPLICATE KEY UPDATE download_url=VALUES(download_url), available=1",
                    (
                        work["id"],
                        str(row["work_id"]),
                        row["resource_id"],
                        f"/api/download/{row['file_id']}" if row.get("file_id") else None,
                        str(row.get("title") or "")[:1024],
                    ),
                )
        results.append(
            {
                **row,
                "action": "create_work_and_rep" if created else "add_rep",
                "index_work_id": work["id"],
                "public_id": work["public_id"],
            }
        )
    if apply:
        api.commit()
    stamp = datetime.now(UTC).strftime("%Y%m%dT%H%M%SZ")
    out = Path("var") / f"repair_unindexed_resources_{stamp}.json"
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(results, ensure_ascii=False, indent=2), encoding="utf-8")
    print(
        {
            "pending": len(pending),
            "would_create": sum(1 for r in results if r["action"] == "would_create_work"),
            "applied": apply,
            "report": str(out),
        }
    )
    storage.close()
    api.close()


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--apply", action="store_true")
    ap.add_argument("--allow-prod", action="store_true")
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--storage-password", default="")
    ap.add_argument("--api-password", default="")
    args = ap.parse_args()
    run(
        args.apply and not args.dry_run,
        args.allow_prod,
        args.storage_password or os.environ.get("OSAP_STORAGE_DB_PASSWORD", ""),
        args.api_password or os.environ.get("OSAP_API_DB_PASSWORD", ""),
    )
