"""Fusiona obras duplicadas seguras en `osap_api.index_works` preservando redirecciones 301.

Agrupa obras del mismo `person_id` que comparten `title_key` limpio (sin el nombre
del compositor incrustado en el título), mismos números de orden y sin conflicto de
catálogo. Mueve sus representaciones a la obra ganadora (la de mayor número de
representaciones), registra cada ID absorbido en `legacy_index_map` (301 automático
en el router SEO) y actualiza `source_count`.

Uso:
    python script/merge_index_duplicates.py --dry-run
    python script/merge_index_duplicates.py --person-id <uuid> --dry-run
    python script/merge_index_duplicates.py --apply
"""

from __future__ import annotations

import argparse
import os
import re
import sys
import tomllib
from collections import defaultdict
from pathlib import Path

import pymysql
from pymysql.cursors import DictCursor

_ROOT = Path(__file__).resolve().parents[1]
if str(_ROOT) not in sys.path:
    sys.path.insert(0, str(_ROOT))

from script.index_works import (  # noqa: E402
    _canonical_catalogue_identity,
    _clean_title_key,
    _title_numbers,
)

_CAT_IN_TITLE_RE = re.compile(
    r"\b(?:KV|Köchel|Koechel|K\.?|BWV|Hob\.?|HWV|TWV|RV|WoO|D\.?|Op\.?|S\.?|Wq\.?)\s*\.?\s*[0-9]+[A-Za-z]?\b",
    re.IGNORECASE,
)


def _norm_cat(catalogue: str) -> str:
    cid = _canonical_catalogue_identity(catalogue)
    if not cid:
        return ""
    return re.sub(r"^kv(?=\d)", "k", cid)


def _norm_nums(title: str) -> tuple[str, ...]:
    stripped = _CAT_IN_TITLE_RE.sub(" ", title or "")
    return tuple(sorted(_title_numbers(stripped)))


def _load_db_config(config_path: str | None) -> dict[str, object]:
    if not config_path and (
        os.environ.get("OSAP_OP_DB_USER") or os.environ.get("OSAP_DB_USER")
    ):
        return {
            "host": os.environ.get("OSAP_OP_DB_HOST") or os.environ.get("OSAP_DB_HOST", "127.0.0.1"),
            "port": int(os.environ.get("OSAP_OP_DB_PORT") or os.environ.get("OSAP_DB_PORT", "3306")),
            "user": os.environ.get("OSAP_OP_DB_USER") or os.environ.get("OSAP_DB_USER", "root"),
            "password": os.environ.get("OSAP_OP_DB_PASSWORD") or os.environ.get("OSAP_DB_PASSWORD", ""),
            "database": os.environ.get("OSAP_OP_DB_NAME") or os.environ.get("OSAP_DB_NAME", "osap_api"),
        }
    candidates = [
        Path(config_path) if config_path else None,
        Path("/etc/openmusicrepository/osap-api.toml"),
        Path("/home/ocw/openmusicrepository.com/osap-api/osap.production.toml"),
        _ROOT / "osap.production.toml",
        _ROOT / "osap.toml",
    ]
    for path in candidates:
        if path and path.is_file():
            with path.open("rb") as fh:
                doc = tomllib.load(fh)
            for section in ("op_store", "database", "mysql", "db"):
                cfg = doc.get(section)
                if isinstance(cfg, dict) and cfg.get("host") and cfg.get("user"):
                    out = dict(cfg)
                    if os.environ.get("OSAP_API_DB_PASSWORD"):
                        out["password"] = os.environ["OSAP_API_DB_PASSWORD"]
                    return out
    return {
        "host": "127.0.0.1",
        "port": 3306,
        "user": "root",
        "password": "",
        "database": "osap_api",
    }


def _connect(cfg: dict[str, object]) -> pymysql.Connection:
    return pymysql.connect(
        host=str(cfg.get("host") or "127.0.0.1"),
        port=int(cfg.get("port") or 3306),
        user=str(cfg.get("user") or "root"),
        password=str(cfg.get("password") or ""),
        database=str(cfg.get("database") or cfg.get("name") or "osap_api"),
        charset="utf8mb4",
        cursorclass=DictCursor,
        autocommit=False,
    )


def _norm_key(row: dict[str, object]) -> str:
    composer = str(row.get("composer_name") or "").strip() or None
    title = str(row.get("title") or "").strip()
    return _clean_title_key(title, composer)


def find_merge_groups(rows: list[dict[str, object]]) -> list[tuple[dict[str, object], list[dict[str, object]]]]:
    """Devuelve [(winner, [losers...])] sin falsos positivos de catálogo ni número."""
    buckets: dict[tuple[str, str, tuple[str, ...]], list[dict[str, object]]] = defaultdict(list)
    for row in rows:
        pid = str(row.get("person_id") or "").strip()
        if not pid:
            continue
        nk = _norm_key(row)
        if len(nk) < 4:
            continue
        nums = _norm_nums(str(row.get("title") or ""))
        buckets[(pid, nk, nums)].append(row)

    merges: list[tuple[dict[str, object], list[dict[str, object]]]] = []
    for (_pid, nk, _nums), group in buckets.items():
        if len(group) < 2:
            continue
        by_cat: dict[str, list[dict[str, object]]] = defaultdict(list)
        no_cat: list[dict[str, object]] = []
        for item in group:
            cat_id = _norm_cat(str(item.get("catalogue") or ""))
            if cat_id:
                by_cat[cat_id].append(item)
            else:
                no_cat.append(item)

        # Títulos de una sola palabra genérica (p. ej. "Minuetto", "Mozart") solo se fusionan
        # si coinciden explícitamente en un mismo catálogo no vacío.
        is_generic_single = len(nk.split()) < 2 and len(nk) < 12

        subgroups: list[list[dict[str, object]]] = []
        if len(by_cat) == 0:
            if not is_generic_single:
                subgroups.append(no_cat)
        elif len(by_cat) == 1:
            only_cat_items = next(iter(by_cat.values()))
            if is_generic_single:
                if len(only_cat_items) >= 2:
                    subgroups.append(only_cat_items)
            else:
                subgroups.append(only_cat_items + no_cat)
        else:
            for items in by_cat.values():
                if len(items) >= 2:
                    subgroups.append(items)

        for sg in subgroups:
            if len(sg) < 2:
                continue
            # Solo fusionar filas con ID numérico (las public_id hash no tienen old_id numérico en legacy_index_map).
            # Si todas tienen id numérico, elegir ganadora por reps DESC, catalogue DESC, id ASC.
            sg_sorted = sorted(
                sg,
                key=lambda r: (
                    -int(r.get("reps") or 0),
                    0 if r.get("catalogue") else 1,
                    int(r["id"]),
                ),
            )
            winner = sg_sorted[0]
            # Solo absorber filas con public_id numérico (`index-<id>`) para garantizar 301 en legacy_index_map.
            losers = [
                r
                for r in sg_sorted[1:]
                if str(r.get("public_id") or "").removeprefix("index-").isdigit()
            ]
            if losers:
                merges.append((winner, losers))
    return merges


def main() -> int:
    parser = argparse.ArgumentParser(description="Fusiona duplicados seguros en index_works con 301.")
    parser.add_argument("--config", default=None, help="Ruta a TOML de configuración BD.")
    parser.add_argument("--person-id", default=None, help="Limitar a un único person_id.")
    parser.add_argument("--limit", type=int, default=0, help="Máximo de grupos a fusionar (0=todos).")
    parser.add_argument("--apply", action="store_true", help="Aplicar cambios en BD (por defecto dry-run).")
    args = parser.parse_args()

    cfg = _load_db_config(args.config)
    conn = _connect(cfg)
    try:
        with conn.cursor() as cur:
            where = "WHERE iw.person_id IS NOT NULL AND iw.person_id <> ''"
            params: list[object] = []
            if args.person_id:
                where += " AND iw.person_id = %s"
                params.append(args.person_id)
            cur.execute(
                f"""
                SELECT iw.id, iw.public_id, iw.title, iw.title_key, iw.person_id,
                       iw.composer_name, iw.catalogue, iw.catalogue_key,
                       COUNT(ir.id) AS reps
                FROM index_works iw
                LEFT JOIN index_representations ir ON ir.work_id = iw.id
                {where}
                GROUP BY iw.id
                """,
                params,
            )
            rows = list(cur.fetchall() or [])

        merges = find_merge_groups(rows)
        if args.limit > 0:
            merges = merges[: args.limit]

        total_losers = sum(len(losers) for _, losers in merges)
        print(
            f"Obras inspeccionadas: {len(rows)} | Grupos a fusionar: {len(merges)} | "
            f"Obras duplicadas a absorber (con 301): {total_losers}"
        )
        for winner, losers in merges[:20]:
            loser_desc = ", ".join(
                f"{item['public_id']} ({item['reps']} reps, tk={item['title_key']!r})"
                for item in losers
            )
            print(
                f"  WIN {winner['public_id']} [{winner['composer_name']}] "
                f"{winner['title']!r} ({winner['reps']} reps)  <--  {loser_desc}"
            )

        if not args.apply:
            print("Modo --dry-run: no se ha modificado nada.")
            return 0

        merged_works = 0
        moved_reps = 0
        with conn.cursor() as cur:
            for winner, losers in merges:
                win_id = int(winner["id"])
                win_cat = winner.get("catalogue")
                win_cat_key = winner.get("catalogue_key")
                for loser in losers:
                    lose_id = int(loser["id"])
                    # 1) Mover representaciones (ignorando duplicados exactos por clave única)
                    moved = cur.execute(
                        "UPDATE IGNORE index_representations SET work_id = %s WHERE work_id = %s",
                        (win_id, lose_id),
                    )
                    moved_reps += int(moved or 0)
                    cur.execute(
                        "DELETE FROM index_representations WHERE work_id = %s",
                        (lose_id,),
                    )
                    # 2) Copiar catálogo si el ganador carecía de él
                    if not win_cat and loser.get("catalogue"):
                        win_cat = loser["catalogue"]
                        win_cat_key = loser.get("catalogue_key")
                        cur.execute(
                            "UPDATE index_works SET catalogue = %s, catalogue_key = %s WHERE id = %s",
                            (win_cat, win_cat_key, win_id),
                        )
                    # 3) Registrar redirección 301 y actualizar cadenas previas
                    cur.execute(
                        """
                        INSERT INTO legacy_index_map (old_id, new_id, method)
                        VALUES (%s, %s, 'dedup_merge')
                        ON DUPLICATE KEY UPDATE new_id = VALUES(new_id), method = VALUES(method)
                        """,
                        (lose_id, win_id),
                    )
                    cur.execute(
                        "UPDATE legacy_index_map SET new_id = %s WHERE new_id = %s",
                        (win_id, lose_id),
                    )
                    # 4) Eliminar fila duplicada de index_works
                    cur.execute("DELETE FROM index_works WHERE id = %s", (lose_id,))
                    merged_works += 1

                # 5) Recalcular source_count y limpiar title_key del ganador si estaba sucio
                cur.execute(
                    """
                    UPDATE index_works
                    SET source_count = (
                        SELECT COUNT(DISTINCT provider) FROM index_representations WHERE work_id = %s
                    )
                    WHERE id = %s
                    """,
                    (win_id, win_id),
                )
            conn.commit()
        print(f"Aplicado: {merged_works} obras duplicadas fusionadas con 301, {moved_reps} representaciones movidas.")
        return 0
    finally:
        conn.close()


if __name__ == "__main__":
    raise SystemExit(main())
