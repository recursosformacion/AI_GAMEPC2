#!/usr/bin/env python
"""Incorpora https://music.dalitio.de/ como fuente primaria para las obras de Christoph Dalitz.

Lee los catálogos públicos de `music.dalitio.de` (`choir/composer.html` e `instr/composer.html`),
empareja cada obra de Christoph Dalitz con `osap_api.index_works` (creando la obra si no
existía, sin alterar ningún `id`/`public_id` existente) e inserta su representación con
`provider='dalitio'` y `quality=100` para que aparezca en primer lugar por delante de los
mirrors (CPDL/IMSLP). También añade `https://music.dalitio.de/` en la ficha del compositor
en `osap_storage`.

Uso:
    python script/sync_dalitio_primary_sources.py --dry-run
    python script/sync_dalitio_primary_sources.py --apply
"""

from __future__ import annotations

import argparse
import html
import os
import re
import sys
import time
import tomllib
import unicodedata
from difflib import SequenceMatcher
from pathlib import Path
from typing import Any
from urllib.request import Request, urlopen

import pymysql
from pymysql.cursors import DictCursor

ROOT = Path(__file__).resolve().parent.parent
USER_AGENT = "OSAP-Music-Catalogue/1.0 (https://openmusicrepository.com; contact@openmusicrepository.com)"
DALITZ_PERSON_ID = "5d8d58a4-8741-4e95-99c1-21f17d93c86c"
DALITZ_WEBSITE = "https://music.dalitio.de/"

_SECTIONS = [
    ("choir", "https://music.dalitio.de/choir/composer.html"),
    ("instr", "https://music.dalitio.de/instr/composer.html"),
]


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


def norm_title(text: str) -> str:
    s = html.unescape(text or "")
    s = unicodedata.normalize("NFKD", s).encode("ascii", "ignore").decode("ascii").lower()
    s = re.sub(r"\b(?:a|à)\s*\d+\b", " ", s)
    s = re.sub(r"[^a-z0-9 ]+", " ", s)
    return re.sub(r"\s+", " ", s).strip()


def slugify(text: str) -> str:
    s = unicodedata.normalize("NFKD", text or "").encode("ascii", "ignore").decode("ascii").lower()
    s = re.sub(r"[^a-z0-9]+", "-", s).strip("-")
    return s[:120] or "work"


def fetch_dalitz_catalogue() -> list[dict[str, str]]:
    items: list[dict[str, str]] = []
    seen_urls: set[str] = set()
    headers = {"User-Agent": USER_AGENT, "Connection": "close"}
    for section, page_url in _SECTIONS:
        body = ""
        for attempt in range(4):
            try:
                req = Request(page_url, headers=headers)
                with urlopen(req, timeout=20) as resp:
                    body = resp.read().decode("utf-8", errors="replace")
                break
            except Exception:
                if attempt == 3:
                    raise
                time.sleep(3.0 * (attempt + 1))
        time.sleep(1.5)
        pattern = re.compile(
            r'<a[^>]+href="((?:\./)?dalitz/([^"/]+)/index\.html)"[^>]*>(.*?)</a>',
            re.IGNORECASE | re.DOTALL,
        )
        for _raw_href, slug, raw_title in pattern.findall(body):
            title = html.unescape(re.sub(r"<[^>]+>", "", raw_title)).strip()
            title = re.sub(r"\s+", " ", title)
            url = f"https://music.dalitio.de/{section}/dalitz/{slug}/"
            if url in seen_urls or not title:
                continue
            seen_urls.add(url)
            items.append(
                {
                    "section": section,
                    "slug": slug,
                    "source_rep_id": f"{section}/dalitz/{slug}",
                    "title": title,
                    "url": url,
                    "norm": norm_title(title),
                }
            )
    return items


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
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--apply", action="store_true")
    args = ap.parse_args()

    catalogue = fetch_dalitz_catalogue()
    print(f"Obras de Christoph Dalitz en music.dalitio.de: {len(catalogue)}", flush=True)

    conn = pymysql.connect(
        host=args.db_host,
        port=args.db_port,
        user=args.db_user,
        password=args.db_password,
        database=args.db_api,
        charset="utf8mb4",
        cursorclass=DictCursor,
        autocommit=False,
    )
    try:
        with conn.cursor() as cur:
            cur.execute(
                f"SELECT id, public_id, title, title_key, person_id "
                f"FROM `{args.db_api}`.index_works "
                "WHERE person_id = %s OR composer_name LIKE '%%Dalitz%%'",
                (DALITZ_PERSON_ID,),
            )
            existing_works = cur.fetchall()
            print(f"Obras de Dalitz existentes en index_works: {len(existing_works)}", flush=True)

            by_norm: dict[str, list[dict[str, Any]]] = {}
            for w in existing_works:
                nt = norm_title(str(w["title"] or ""))
                by_norm.setdefault(nt, []).append(w)

            matched_links: list[tuple[int, dict[str, str]]] = []
            to_create: list[dict[str, str]] = []

            for item in catalogue:
                nt = item["norm"]
                hits = list(by_norm.get(nt, []))
                if not hits:
                    # Buscar coincidencia por prefijo/contenido o similitud alta (>=0.86)
                    for w in existing_works:
                        wn = norm_title(str(w["title"] or ""))
                        if not wn:
                            continue
                        if (
                            nt
                            and (wn == nt or wn.startswith(nt + " ") or nt.startswith(wn + " "))
                        ) or SequenceMatcher(None, nt, wn).ratio() >= 0.88:
                            hits.append(w)
                if hits:
                    seen_ids = set()
                    for w in hits:
                        wid = int(w["id"])
                        if wid not in seen_ids:
                            seen_ids.add(wid)
                            matched_links.append((wid, item))
                else:
                    to_create.append(item)

            print(
                f"Plan: enlazar {len(matched_links)} representaciones primarias en obras existentes | "
                f"crear {len(to_create)} obras nuevas de Dalitz",
                flush=True,
            )
            for wid, item in matched_links[:10]:
                print(f"  LINK index-{wid} <- {item['title']} ({item['url']})", flush=True)
            for item in to_create[:10]:
                print(f"  NEW  {item['title']} ({item['url']})", flush=True)

            if not args.apply:
                return 0

            affected_ids: set[int] = set()
            for wid, item in matched_links:
                cur.execute(
                    f"INSERT INTO `{args.db_api}`.index_representations "
                    "(work_id, provider, source_rep_id, resource_id, format, download_url, "
                    "title_provider, available, quality) "
                    "VALUES (%s, 'dalitio', %s, 0, 'html', %s, %s, 1, 100) "
                    "ON DUPLICATE KEY UPDATE download_url=VALUES(download_url), "
                    "title_provider=VALUES(title_provider), available=1, quality=100",
                    (wid, item["source_rep_id"], item["url"], item["title"][:1024]),
                )
                affected_ids.add(wid)

            for item in to_create:
                tk = item["norm"][:255] or slugify(item["title"])
                cur.execute(
                    f"INSERT INTO `{args.db_api}`.index_works "
                    "(title, title_key, composer_name, person_id, source_count, updated_at) "
                    "VALUES (%s, %s, 'Christoph Dalitz', %s, 1, NOW())",
                    (item["title"][:512], tk, DALITZ_PERSON_ID),
                )
                new_id = int(cur.lastrowid)
                cur.execute(
                    f"UPDATE `{args.db_api}`.index_works SET public_id = CONCAT('index-', id) "
                    "WHERE id = %s",
                    (new_id,),
                )
                cur.execute(
                    f"INSERT INTO `{args.db_api}`.index_representations "
                    "(work_id, provider, source_rep_id, resource_id, format, download_url, "
                    "title_provider, available, quality) "
                    "VALUES (%s, 'dalitio', %s, 0, 'html', %s, %s, 1, 100)",
                    (new_id, item["source_rep_id"], item["url"], item["title"][:1024]),
                )
                affected_ids.add(new_id)

            if affected_ids:
                ph = ",".join(["%s"] * len(affected_ids))
                cur.execute(
                    f"UPDATE `{args.db_api}`.index_works w SET w.source_count = ("
                    f"SELECT COUNT(DISTINCT provider) FROM `{args.db_api}`.index_representations r "
                    "WHERE r.work_id = w.id) "
                    f"WHERE w.id IN ({ph})",
                    sorted(affected_ids),
                )

            # Añadir web oficial a la ficha del compositor en osap_storage
            if args.db_omr:
                cur.execute(
                    f"SELECT persons_biography_references FROM `{args.db_omr}`.persons "
                    "WHERE persons_id = %s",
                    (DALITZ_PERSON_ID,),
                )
                prow = cur.fetchone()
                if prow is not None:
                    refs = str(prow.get("persons_biography_references") or "").strip()
                    if "music.dalitio.de" not in refs:
                        new_refs = (refs + "\n" + DALITZ_WEBSITE).strip() if refs else DALITZ_WEBSITE
                        cur.execute(
                            f"UPDATE `{args.db_omr}`.persons "
                            "SET persons_biography_references = %s, persons_updated_at = NOW(6) "
                            "WHERE persons_id = %s",
                            (new_refs, DALITZ_PERSON_ID),
                        )
                cur.execute(
                    f"SELECT 1 FROM `{args.db_omr}`.persons_identity "
                    "WHERE persons_id = %s AND identity_type = 'website' AND identity_value = %s LIMIT 1",
                    (DALITZ_PERSON_ID, DALITZ_WEBSITE),
                )
                if not cur.fetchone():
                    cur.execute(
                        f"INSERT INTO `{args.db_omr}`.persons_identity "
                        "(persons_id, identity_name, identity_name_norm, identity_type, "
                        "identity_value, identity_source, identity_is_anchor) "
                        "VALUES (%s, 'Christoph Dalitz', 'christoph dalitz', 'website', %s, 'author-request', 1)",
                        (DALITZ_PERSON_ID, DALITZ_WEBSITE),
                    )

            conn.commit()
            print(
                f"OK: {len(affected_ids)} obras de Dalitz actualizadas con fuente primaria music.dalitio.de.",
                flush=True,
            )
    finally:
        conn.close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
