#!/usr/bin/env python
"""Unifica `amigos_groups.id` (y sus columnas FK hijas/nietas) a UUID de 36 caracteres.

Amplía de `CHAR(32)` a `VARCHAR(36)` (soltando y recreando dinámicamente las FKs
que referencian `amigos_groups.id` y `amigos_coral_details.group_id`, requisito de
MySQL 8) y convierte cualquier ID antiguo (hex de 16 chars) a su UUID canónico
(el de `osap_auth.entities.id` cuando se pasa con `--map`, o un UUID v4 nuevo si no).

Uso:
    python script/migrate_amigos_group_uuid.py --database osap_api --dry-run
    python script/migrate_amigos_group_uuid.py --database osap_api --apply \
        --map 719c3051fab035e1=be3c21d1-b43f-484e-a31e-d107a5774d22
"""
from __future__ import annotations

import argparse
import re
import uuid

import pymysql

UUID_RE = re.compile(
    r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$", re.IGNORECASE
)

CHILD_COLUMNS: tuple[tuple[str, str], ...] = (
    ("amigos_articles", "group_id"),
    ("amigos_actuaciones", "organizer_group_id"),
    ("amigos_group_history", "group_id"),
    ("amigos_members", "group_id"),
    ("amigos_group_links", "group_id"),
    ("amigos_coral_details", "group_id"),
    ("amigos_coral_attributes", "group_id"),
    ("amigos_group_catalog", "group_id"),
    ("amigos_actuacion_groups", "group_id"),
    ("amigos_events", "group_id"),
    ("amigos_uploads", "group_id"),
)


def _table_exists(cur: pymysql.cursors.Cursor, table: str) -> bool:
    cur.execute(
        "SELECT COUNT(*) FROM information_schema.tables "
        "WHERE table_schema = DATABASE() AND table_name = %s",
        (table,),
    )
    row = cur.fetchone()
    return bool(row and int(row[0]) > 0)


def _col_info(cur: pymysql.cursors.Cursor, table: str, col: str) -> tuple[str, str] | None:
    cur.execute(
        "SELECT COLUMN_TYPE, IS_NULLABLE FROM information_schema.columns "
        "WHERE table_schema = DATABASE() AND table_name = %s AND column_name = %s",
        (table, col),
    )
    row = cur.fetchone()
    return (str(row[0]), str(row[1])) if row else None


def _referencing_fks(
    cur: pymysql.cursors.Cursor,
) -> list[tuple[str, str, str, str, str, str, str]]:
    cur.execute(
        """
        SELECT kcu.TABLE_NAME, kcu.CONSTRAINT_NAME, kcu.COLUMN_NAME,
               kcu.REFERENCED_TABLE_NAME, kcu.REFERENCED_COLUMN_NAME,
               rc.DELETE_RULE, rc.UPDATE_RULE
        FROM information_schema.KEY_COLUMN_USAGE kcu
        JOIN information_schema.REFERENTIAL_CONSTRAINTS rc
          ON rc.CONSTRAINT_SCHEMA = kcu.TABLE_SCHEMA
         AND rc.CONSTRAINT_NAME = kcu.CONSTRAINT_NAME
         AND rc.TABLE_NAME = kcu.TABLE_NAME
        WHERE kcu.TABLE_SCHEMA = DATABASE()
          AND (
            (kcu.REFERENCED_TABLE_NAME = 'amigos_groups' AND kcu.REFERENCED_COLUMN_NAME = 'id')
            OR (kcu.REFERENCED_TABLE_NAME = 'amigos_coral_details' AND kcu.REFERENCED_COLUMN_NAME = 'group_id')
          )
        ORDER BY kcu.TABLE_NAME, kcu.CONSTRAINT_NAME
        """
    )
    return [
        (str(r[0]), str(r[1]), str(r[2]), str(r[3]), str(r[4]), str(r[5]), str(r[6]))
        for r in cur.fetchall()
    ]


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--host", default="127.0.0.1")
    ap.add_argument("--user", default="osap2027")
    ap.add_argument("--password", default="2027osapdb")
    ap.add_argument("--database", default="osap_api")
    ap.add_argument(
        "--map",
        dest="mappings",
        action="append",
        default=[],
        help="Mapeo explícito old_id=new_uuid (repetible)",
    )
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--apply", action="store_true")
    args = ap.parse_args()

    do_apply = bool(args.apply and not args.dry_run)
    explicit_map: dict[str, str] = {}
    for item in args.mappings:
        if "=" not in item:
            raise SystemExit(f"Mapeo inválido (esperado old=new): {item}")
        old, new = item.split("=", 1)
        old, new = old.strip(), new.strip().lower()
        if not UUID_RE.match(new):
            raise SystemExit(f"El destino no es un UUID válido: {new}")
        explicit_map[old] = new

    conn = pymysql.connect(
        host=args.host,
        user=args.user,
        password=args.password,
        database=args.database,
        charset="utf8mb4",
        autocommit=False,
        ssl_disabled=args.host in ("127.0.0.1", "localhost"),
    )
    try:
        with conn.cursor() as cur:
            if not _table_exists(cur, "amigos_groups"):
                print("amigos_groups no existe en esta BD; nada que migrar.")
                return 0

            alters: list[str] = []
            info = _col_info(cur, "amigos_groups", "id")
            if info and info[0].lower() != "varchar(36)":
                alters.append("ALTER TABLE amigos_groups MODIFY COLUMN id VARCHAR(36) NOT NULL")

            present_children: list[tuple[str, str]] = []
            for table, col in CHILD_COLUMNS:
                cinfo = _col_info(cur, table, col)
                if cinfo is None:
                    continue
                present_children.append((table, col))
                if cinfo[0].lower() != "varchar(36)":
                    null_sql = "NULL" if cinfo[1].upper() == "YES" else "NOT NULL"
                    alters.append(f"ALTER TABLE {table} MODIFY COLUMN {col} VARCHAR(36) {null_sql}")

            fks = _referencing_fks(cur)

            cur.execute("SELECT id, name FROM amigos_groups ORDER BY id")
            rows = cur.fetchall()
            plan: list[tuple[str, str, str]] = []
            for raw_id, name in rows:
                old_id = str(raw_id)
                if UUID_RE.match(old_id):
                    continue
                new_id = explicit_map.get(old_id) or str(uuid.uuid4())
                plan.append((old_id, new_id, str(name)))

            mode = "APPLY" if do_apply else "DRY-RUN"
            print(f"[{mode}] BD: {args.database}@{args.host}")
            print(
                f"[{mode}] ALTERs de columna pendientes: {len(alters)} "
                f"(FKs a soltar/recrear: {len(fks) if alters else 0})"
            )
            for stmt in alters:
                print(f"  - {stmt}")
            print(f"[{mode}] Grupos a migrar a UUID: {len(plan)}")
            for old_id, new_id, name in plan:
                print(f"  - {old_id} -> {new_id} ({name})")

            if not do_apply:
                print("[DRY-RUN] Sin cambios en BD.")
                return 0

            if alters:
                for table, fk_name, *_rest in fks:
                    cur.execute(f"ALTER TABLE {table} DROP FOREIGN KEY {fk_name}")
                for stmt in alters:
                    cur.execute(stmt)
                for table, fk_name, col, ref_table, ref_col, del_rule, upd_rule in fks:
                    cur.execute(
                        f"ALTER TABLE {table} ADD CONSTRAINT {fk_name} "
                        f"FOREIGN KEY ({col}) REFERENCES {ref_table} ({ref_col}) "
                        f"ON DELETE {del_rule} ON UPDATE {upd_rule}"
                    )

            if plan:
                cur.execute("SET FOREIGN_KEY_CHECKS = 0")
                try:
                    for old_id, new_id, _name in plan:
                        for table, col in present_children:
                            cur.execute(
                                f"UPDATE {table} SET {col} = %s WHERE {col} = %s",
                                (new_id, old_id),
                            )
                        cur.execute(
                            "UPDATE amigos_groups SET id = %s WHERE id = %s",
                            (new_id, old_id),
                        )
                    conn.commit()
                except Exception:
                    conn.rollback()
                    raise
                finally:
                    cur.execute("SET FOREIGN_KEY_CHECKS = 1")
            else:
                conn.commit()

            print(f"[APPLY] Migración completada: {len(alters)} ALTERs, {len(plan)} grupos migrados.")
            return 0
    finally:
        conn.close()


if __name__ == "__main__":
    raise SystemExit(main())
