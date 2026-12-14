"""Proveedor de catálogo virtual respaldado por el índice local de osap-api.

El índice (`index_works` + `index_representations` en la BD operativa de osap-api)
es el resultado normalizado y deduplicado de varios catálogos. Este proveedor busca
en el índice y produce candidatos con el `provider_id` real de cada representación
(omr, imslp, mutopia, musicbrainz), de modo que el orquestador puede responder desde
el índice (rápido, determinista) y solo consultar en vivo a los proveedores no
indexados (p. ej. RISM).
"""

from __future__ import annotations

import datetime
import logging
import os
import re
import unicodedata
from typing import TYPE_CHECKING, Any

import pymysql
from pymysql.cursors import DictCursor

from src.osap.application.metadata_normalizer import MetadataNormalizer
from src.osap.domain.candidate_representation import CandidateRepresentation
from src.osap.domain.catalog_capabilities import CatalogCapabilities
from src.osap.domain.catalog_info import CatalogInfo
from src.osap.domain.catalog_status import CatalogStatus
from src.osap.domain.errors import ScoreResolutionError
from src.osap.domain.output_format import OutputFormat
from src.osap.domain.search_request import SearchRequest
from src.osap.domain.value_objects import (
    CandidateId,
    CatalogId,
    Confidence,
    ProviderId,
    WorkId,
)
from src.osap.domain.work_descriptor import WorkDescriptor
from src.osap.infrastructure.catalogs.index.licenses import resolve_license
from src.osap.ports.catalog_provider import ICatalogProvider

if TYPE_CHECKING:
    from src.osap.domain.acquisition_result import AcquisitionResult
    from src.osap.domain.resolve_request import ResolveRequest

logger = logging.getLogger("osap.index_provider")

_FORMAT_BY_VALUE: dict[str, OutputFormat] = {
    "musicxml": OutputFormat.MUSICXML,
    "mxl": OutputFormat.MUSICXML,
    "xml": OutputFormat.MUSICXML,
    "mei": OutputFormat.MEI,
    "midi": OutputFormat.MIDI,
    "mid": OutputFormat.MIDI,
    "pdf": OutputFormat.PDF,
    "json": OutputFormat.SCORE,
    "mp3": OutputFormat.AUDIO,
    "audio": OutputFormat.AUDIO,
    "mus": OutputFormat.MUS,
    "sib": OutputFormat.SIB,
    "mscz": OutputFormat.MSCZ,
    "capx": OutputFormat.CAPX,
}

_INDEXED_PROVIDERS = ("omr", "imslp", "mutopia", "musicbrainz", "cpdl")

# Prefijos de catálogo: BWV 232 == BWV.232 == Bwv 232; KV 618 == K. 618 == K618.
# Incluye sinónimos (Köchel: K./KV/Kochel Verzeichnis/Koch. Ver./Köchel).
_CATALOGUE_PREFIX_RE = re.compile(
    r"(?i)(?<![a-z0-9])"
    r"((?:bwv|kv|kochel(?:[^a-z0-9]+ver(?:zeichnis)?)?|k\u00f6chel|koch(?:\.?\s*ver)?|k\.?|op\.?|opus|hob\.?|d\.?|r\.?|wq\.?|s\.?|l\.?|twv)\s*\.?\s*(?:no\.?\s*)?)"
    r"(\d{1,4}[a-z]?(?:[-/.]\d{1,3}[a-z]?)*|[IVXLCDM]{1,6}\s*:\s*\d{1,3})"
)


def _catalogue_normalized(text: str) -> str:
    """Normaliza un catálogo escrito a su clave: 'K. 618' / 'KV 618' / 'k618' -> 'k618'.

    Los sinónimos de Köchel convergen a 'k': 'Koch. Ver. No. 618' -> 'k618'.
    """
    if not text:
        return ""
    m = _CATALOGUE_PREFIX_RE.search(text)
    if not m:
        return ""
    prefix = unicodedata.normalize("NFKD", m.group(1)).encode("ascii", "ignore").decode().lower()
    key_prefix = "k" if re.search(r"koch|kochel|k\.|kv", prefix) else re.sub(r"[^a-z0-9]", "", prefix)
    number = re.sub(r"[^a-z0-9]", "", m.group(2).lower())
    return f"{key_prefix}{number}"


def _catalogue_variants(text: str) -> list[str]:
    """Variantes compactas de un catálogo para matchear contra `title` de forma difusa.

    'D 547' -> ['D 547', 'D.547', 'D547', 'D 547']; 'KV 618' -> ['KV 618', 'KV.618',
    'KV618', 'KV 618']. Cada variante conserva mayúsculas del prefijo para LIKE.
    """
    m = _CATALOGUE_PREFIX_RE.search(text)
    if not m:
        return []
    prefix = m.group(1).strip().rstrip(".")
    number = m.group(2)
    plain_prefix = prefix.replace(".", "")
    variants = {
        f"{prefix} {number}",
        f"{prefix}.{number}",
        f"{prefix}{number}",
        f"{plain_prefix}{number}",
        f"{plain_prefix} {number}",
    }
    return [v for v in sorted(variants) if v]


class IndexCatalogProvider(ICatalogProvider):
    """Búsqueda sobre el índice local (works + representaciones).

    Es un proveedor *offline*: nunca hace llamadas de red. `search()` consulta
    `index_works` filtrado por título/compositor/catálogo y devuelve un candidato
    por representación indexada, con `provider_id` = proveedor real.
    """

    def __init__(
        self,
        *,
        host: str,
        user: str,
        password: str,
        database: str,
        port: int = 3306,
        name: str = "index",
        max_results: int = 2000,
        storage_database: str = "osap_storage",
    ) -> None:
        self._provider_id = ProviderId(name)
        self._host = host
        self._user = user
        self._password = password
        self._database = database
        self._port = port
        self._max_results = max_results
        self._storage_database = storage_database
        self._fulltext_available: bool | None = None

    def _has_fulltext(self, conn: pymysql.connections.Connection[DictCursor]) -> bool:
        """Detecta el índice FULLTEXT `ft_idx_title_composer` (una sola vez).

        Si la migración de esquema todavía no se ha aplicado (deploy previo), la
        búsqueda cae a LIKE hasta que el índice exista. Nunca lanza.
        """
        if self._fulltext_available is not None:
            return self._fulltext_available
        available = False
        try:
            with conn.cursor() as cur:
                cur.execute(
                    "SELECT COUNT(*) AS n FROM information_schema.statistics "
                    "WHERE table_schema = DATABASE() AND table_name = 'index_works' "
                    "AND index_name = 'ft_idx_title_composer'"
                )
                row = cur.fetchone()
                available = bool(row and row["n"] > 0)
        except Exception:  # noqa: BLE001
            available = False
        self._fulltext_available = available
        return available

    @property
    def provider_id(self) -> ProviderId:
        return self._provider_id

    @property
    def indexed_providers(self) -> tuple[str, ...]:
        """Proveedores cubiertos por el índice: SOLO se consultan en vivo NO (se sirven del índice)."""
        return _INDEXED_PROVIDERS

    def capabilities(self) -> CatalogCapabilities:
        return CatalogCapabilities(
            provider_id=self.provider_id,
            offline=True,
            supports_download=False,
            formats=tuple(_FORMAT_BY_VALUE.values()),
        )

    def metadata(self) -> CatalogInfo:
        return CatalogInfo(
            catalog_id=CatalogId(self._provider_id.value),
            name=self._provider_id.value,
            provider_id=self.provider_id,
            source="osap-api index",
            status=CatalogStatus.AVAILABLE,
        )

    def get_representation(self, rep_id: str) -> dict[str, object] | None:
        """Resuelve una representación del índice por su id determinista.

        Formato: ``idx-<work_id>-<provider>-<resource_id>-<format>`` (producido por el
        Platform API). `resource_id` es 0 en los proveedores legacy (OMR/IMSLP/MusicBrainz).
        Permite servir `view`/`download` sin depender de la caché en memoria.
        """
        parts = rep_id.split("-")
        if len(parts) < 5 or parts[0] != "idx":
            return None
        # El id público de la obra puede contener guiones (slug): se toma todo el
        # tramo central, no solo el primer segmento.
        provider = parts[-3]
        resource_part = parts[-2]
        fmt = parts[-1]
        work_ref = "-".join(parts[1:-3])
        if not work_ref:
            return None
        work_public = f"index-{work_ref}"
        work_id = work_ref
        conn = None
        try:
            conn = pymysql.connect(
                host=self._host,
                user=self._user,
                password=self._password,
                database=self._database,
                port=self._port,
                cursorclass=DictCursor,
            )
            with conn.cursor() as cur:
                if resource_part.isdigit() and int(resource_part) > 0:
                    # Identidad exacta (CPDL): resource concreto de una edición.
                    cur.execute(
                        "SELECT i.title, i.composer_name, i.catalogue, "
                        "r.provider, r.format, r.download_url "
                        "FROM index_representations r JOIN index_works i ON i.id = r.work_id "
                        "WHERE (i.public_id = %s OR i.id = %s) "
                        "AND r.provider = %s AND r.resource_id = %s LIMIT 1",
                        (work_public, work_id, provider, resource_part),
                    )
                else:
                    # Legacy (resource_id=0): se elige por formato, como antes.
                    cur.execute(
                        "SELECT i.title, i.composer_name, i.catalogue, "
                        "r.provider, r.format, r.download_url "
                        "FROM index_representations r JOIN index_works i ON i.id = r.work_id "
                        "WHERE (i.public_id = %s OR i.id = %s) AND r.provider = %s "
                        "ORDER BY (r.format = %s) DESC, r.id LIMIT 1",
                        (work_public, work_id, provider, fmt),
                    )
                row = cur.fetchone()
        except Exception:  # noqa: BLE001 — nunca tumbar por el índice
            logger.warning("No se pudo resolver la representación %s en el índice", rep_id, exc_info=True)
            return None
        finally:
            if conn is not None:
                conn.close()
        if not row:
            return None
        url = str(row.get("download_url") or "")
        pid = str(row.get("provider") or "")
        download = url if (url and pid in ("omr", "mutopia")) else None
        return {
            "download_url": download,
            "view_url": None if download else (url or None),
            "composer": row.get("composer_name"),
            "title": row.get("title"),
            "catalogue": row.get("catalogue"),
            "format": str(row.get("format") or ""),
            "provider": pid,
            "work_id": work_id,
        }

    def search(self, request: SearchRequest) -> tuple[CandidateRepresentation, ...]:
        try:
            conn = pymysql.connect(
                host=self._host,
                user=self._user,
                password=self._password,
                database=self._database,
                port=self._port,
                charset="utf8mb4",
                cursorclass=DictCursor,
                autocommit=True,
            )
        except pymysql.err.OperationalError as exc:
            logger.warning("index provider: MySQL no disponible (%s)", exc)
            return ()
        try:
            use_fulltext = self._has_fulltext(conn)
            query, args = _build_sql(request, self._max_results, use_fulltext=use_fulltext)
            if query is None:
                return ()
            with conn.cursor() as cur:
                cur.execute(query, args)
                rows = cur.fetchall()
        except pymysql.err.OperationalError as exc:
            logger.warning("index provider: error consultando índice (%s)", exc)
            return ()
        finally:
            conn.close()
        license_map = self._licenses_for_resources(
            {int(r.get("resource_id") or 0) for r in rows if int(r.get("resource_id") or 0) > 0}
        )
        return tuple(
            _row_to_candidate(r, license_map.get(int(r.get("resource_id") or 0))) for r in rows
        )

    def _licenses_for_resources(self, resource_ids: set[int]) -> dict[int, dict[str, Any]]:
        """Licencias de los recursos, en una consulta batch a storage.

        El índice no guarda licencias: se recuperan aquí de `representations` con
        respaldo de `works`. Si storage no está disponible, se devuelve `{}` y los
        recursos quedan sin licencia (la UI muestra «no indicada»).
        """
        if not resource_ids:
            return {}
        placeholders = ", ".join(["%s"] * len(resource_ids))
        try:
            conn = pymysql.connect(
                host=self._host,
                user=self._user,
                password=self._password,
                database=self._storage_database,
                port=self._port,
                charset="utf8mb4",
                cursorclass=DictCursor,
                autocommit=True,
            )
        except pymysql.err.OperationalError as exc:
            logger.warning("index provider: storage de licencias no disponible (%s)", exc)
            return {}
        try:
            with conn.cursor() as cur:
                cur.execute(
                    "SELECT wr.id AS resource_id, "
                    "r.representations_license AS rep_license, "
                    "w.works_license AS work_license, "
                    "w.works_source_url AS source_url "
                    "FROM works_resources wr "
                    "JOIN works w ON w.id = wr.works_resources_work_id "
                    "LEFT JOIN representations r "
                    "ON r.id = wr.works_resources_representation_id "
                    f"WHERE wr.id IN ({placeholders})",
                    tuple(resource_ids),
                )
                rows = cur.fetchall()
        except pymysql.err.OperationalError as exc:
            logger.warning("index provider: error leyendo licencias (%s)", exc)
            return {}
        finally:
            conn.close()
        resolved: dict[int, dict[str, Any]] = {}
        for row in rows:
            info = resolve_license(row.get("rep_license"), row.get("work_license"))
            source_url = str(row.get("source_url") or "").strip() or None
            if info is None and not source_url:
                continue
            entry = dict(info or {})
            if source_url:
                entry["source_url"] = source_url
            resolved[int(row["resource_id"])] = entry
        return resolved

    def count_works_by_composer_ids(self, person_ids: list[str]) -> dict[str, int]:
        """Obras del índice por `person_id` (una consulta GROUP BY). {} si falla."""
        ids = [str(cid) for cid in person_ids if cid]
        if not ids:
            return {}
        try:
            conn = pymysql.connect(
                host=self._host,
                user=self._user,
                password=self._password,
                database=self._database,
                port=self._port,
                charset="utf8mb4",
                cursorclass=DictCursor,
                autocommit=True,
            )
        except pymysql.err.OperationalError as exc:
            logger.warning("index provider: MySQL no disponible (%s)", exc)
            return {}
        try:
            placeholders = ", ".join(["%s"] * len(ids))
            sql = (
                "SELECT person_id, COUNT(*) AS total FROM index_works "
                f"WHERE person_id IN ({placeholders}) GROUP BY person_id"
            )
            with conn.cursor() as cur:
                cur.execute(sql, tuple(ids))
                rows = cur.fetchall()
        except pymysql.err.OperationalError as exc:
            logger.warning("index provider: error contando obras (%s)", exc)
            return {}
        finally:
            conn.close()
        return {str(row["person_id"]): int(row["total"]) for row in rows}

    def _analytics_stats(self, work_ref: str) -> dict[str, object]:
        """Consultas/descargas acumuladas de la obra (tablas de analytics de osap-api)."""
        stats: dict[str, object] = {"consults": 0, "downloads": 0, "download_bytes": 0, "last_day": None}
        conn = None
        try:
            conn = pymysql.connect(
                host=self._host, user=self._user, password=self._password,
                database=self._database, port=self._port, charset="utf8mb4",
                cursorclass=DictCursor, autocommit=True,
            )
            with conn.cursor() as cur:
                cur.execute(
                    "SELECT COALESCE(SUM(consults), 0) AS consults, MAX(day) AS last_day "
                    "FROM analytics_consults_daily WHERE work_id IN (%s, %s)",
                    (f"index-{work_ref}", work_ref),
                )
                consult = cur.fetchone() or {}
                cur.execute(
                    "SELECT COALESCE(SUM(quantity), 0) AS downloads, "
                    "COALESCE(SUM(bytes), 0) AS bytes, MAX(day) AS last_day "
                    "FROM analytics_downloads WHERE work_id IN (%s, %s)",
                    (f"index-{work_ref}", work_ref),
                )
                download = cur.fetchone() or {}
            stats = {
                "consults": int(consult.get("consults") or 0),
                "downloads": int(download.get("downloads") or 0),
                "download_bytes": int(download.get("bytes") or 0),
                "last_day": consult.get("last_day") or download.get("last_day"),
            }
        except Exception:  # noqa: BLE001 — estadísticas opcionales
            pass
        finally:
            if conn is not None:
                conn.close()
        return stats

    def alias_target_id(self, work_id: str) -> str | None:
        """Current id for an old id in index_id_aliases."""
        work_ref = work_id[len("index-"):] if work_id.startswith("index-") else work_id
        if not work_ref.isdigit():
            return None
        conn = None
        try:
            conn = pymysql.connect(
                host=self._host,
                user=self._user,
                password=self._password,
                database=self._database,
                port=self._port,
                charset="utf8mb4",
                cursorclass=DictCursor,
                autocommit=True,
            )
            with conn.cursor() as cur:
                cur.execute(
                    "SELECT w.public_id FROM index_id_aliases a "
                    "JOIN index_works w ON w.id = a.new_id "
                    "WHERE a.old_id = %s LIMIT 1",
                    (work_ref,),
                )
                row = cur.fetchone()
                return str(row["public_id"]) if row and row.get("public_id") else None
        except (pymysql.err.OperationalError, pymysql.err.ProgrammingError):
            return None
        finally:
            if conn is not None:
                conn.close()

    _EDITABLE_FORMATS_SQL = (
        "'musicxml', 'mxl', 'xml', 'mei', 'lilypond', 'ly', 'abc', "
        "'kern', 'krn', 'midi', 'mid', 'mscz', 'musescore'"
    )

    def _public_search_filter(
        self,
        query: str,
        *,
        genre_id: int | None,
        composer: str | None,
        editable_only: bool = False,
    ) -> tuple[str, list[object]]:
        """Construye el WHERE único de la búsqueda pública.

        Los términos se combinan con AND y se buscan tanto en título como en
        compositor, por lo que el orden de las palabras no cambia el resultado.
        """
        raw = (query or "").strip()
        clauses: list[str] = []
        params: list[object] = []
        if raw:
            if "*" in raw or "?" in raw:
                pattern = "".join(
                    "%" if char == "*" else "_" if char == "?" else char
                    for char in raw
                ).replace("%%", "%")
                clauses.append("(i.title LIKE %s OR i.composer_name LIKE %s)")
                params.extend([pattern, pattern])
            else:
                for token in re.split(r"\s+", raw):
                    token = token.strip()
                    if not token:
                        continue
                    pattern = f"%{token.replace('%', r'\%').replace('_', r'\_')}%"
                    clauses.append("(i.title LIKE %s OR i.composer_name LIKE %s)")
                    params.extend([pattern, pattern])
        if composer:
            composer_pattern = f"%{composer.strip().replace('%', r'\%').replace('_', r'\_')}%"
            clauses.append("i.composer_name LIKE %s")
            params.append(composer_pattern)
        if genre_id is not None:
            clauses.append("i.genre_id = %s")
            params.append(genre_id)
        if editable_only:
            clauses.append(
                f"EXISTS (SELECT 1 FROM index_representations r WHERE r.work_id = i.id "
                f"AND LOWER(r.format) IN ({self._EDITABLE_FORMATS_SQL}))"
            )
        where = " AND ".join(clauses) if clauses else "1=1"
        return where, params

    def search_public_works(
        self,
        query: str,
        *,
        genre_id: int | None,
        composer: str | None = None,
        editable_only: bool = False,
        limit: int,
        offset: int,
    ) -> list[dict[str, object]]:
        """Busca directamente en `index_works`: todas tienen ficha pública."""
        where, params = self._public_search_filter(
            query, genre_id=genre_id, composer=composer, editable_only=editable_only
        )
        conn = None
        try:
            conn = pymysql.connect(
                host=self._host,
                user=self._user,
                password=self._password,
                database=self._database,
                port=self._port,
                charset="utf8mb4",
                cursorclass=DictCursor,
                autocommit=True,
            )
            with conn.cursor() as cur:
                cur.execute(
                    "SELECT i.id, i.public_id, i.title, i.composer_name AS composer, "
                    "i.catalogue, i.year, i.instrumentation, "
                    "  (SELECT COUNT(*) FROM index_representations r "
                    "   WHERE r.work_id = i.id) AS representations, "
                    "  (SELECT COUNT(DISTINCT r.provider) FROM index_representations r "
                    "   WHERE r.work_id = i.id) AS providers, "
                    f"  EXISTS (SELECT 1 FROM index_representations r WHERE r.work_id = i.id "
                    f"   AND LOWER(r.format) IN ({self._EDITABLE_FORMATS_SQL})) AS has_editable "
                    f"FROM index_works i WHERE {where} "
                    "ORDER BY representations DESC, providers DESC, i.title, i.id LIMIT %s OFFSET %s",
                    [*params, limit, offset],
                )
                return [dict(row) for row in cur.fetchall()]
        except (pymysql.err.OperationalError, pymysql.err.ProgrammingError):
            return []
        finally:
            if conn is not None:
                conn.close()

    def count_public_works(
        self,
        query: str,
        *,
        genre_id: int | None,
        composer: str | None = None,
        editable_only: bool = False,
    ) -> int:
        """Total de la misma consulta que `search_public_works`."""
        where, params = self._public_search_filter(
            query, genre_id=genre_id, composer=composer, editable_only=editable_only
        )
        conn = None
        try:
            conn = pymysql.connect(
                host=self._host,
                user=self._user,
                password=self._password,
                database=self._database,
                port=self._port,
                charset="utf8mb4",
                cursorclass=DictCursor,
                autocommit=True,
            )
            with conn.cursor() as cur:
                cur.execute(
                    f"SELECT COUNT(*) AS total FROM index_works i WHERE {where}",
                    params,
                )
                row = cur.fetchone()
                return int(str(row["total"])) if row else 0
        except (pymysql.err.OperationalError, pymysql.err.ProgrammingError):
            return 0
        finally:
            if conn is not None:
                conn.close()

    def public_ids_for_storage_resources(
        self, resource_ids: list[int]
    ) -> dict[int, dict[str, object]]:
        """Mapea `works_resources.id` de storage a la ficha pública del índice.

        Es el puente fiable entre la búsqueda de storage y `index_works`, ya que
        los ids internos de almacenamiento e índice no comparten secuencia.
        """
        ids = sorted({int(value) for value in resource_ids if value})
        if not ids:
            return {}
        placeholders = ", ".join(["%s"] * len(ids))
        conn = None
        try:
            conn = pymysql.connect(
                host=self._host,
                user=self._user,
                password=self._password,
                database=self._database,
                port=self._port,
                charset="utf8mb4",
                cursorclass=DictCursor,
                autocommit=True,
            )
            with conn.cursor() as cur:
                cur.execute(
                    "SELECT ir.resource_id, i.public_id, i.title, "
                    "  (SELECT COUNT(*) FROM index_representations r2 "
                    "   WHERE r2.work_id = i.id) AS representations, "
                    "  (SELECT COUNT(DISTINCT r2.provider) FROM index_representations r2 "
                    "   WHERE r2.work_id = i.id) AS providers "
                    "FROM index_representations ir "
                    "JOIN index_works i ON i.id = ir.work_id "
                    f"WHERE ir.resource_id IN ({placeholders}) "
                    "ORDER BY (ir.download_url IS NOT NULL) DESC, ir.available DESC, i.id",
                    ids,
                )
                result: dict[int, dict[str, object]] = {}
                for row in cur.fetchall():
                    resource_id = int(row["resource_id"])
                    if resource_id in result:
                        continue
                    public_id = str(row["public_id"] or "")
                    title = str(row["title"] or "")
                    if public_id and title:
                        result[resource_id] = {
                            "public_id": public_id,
                            "title": title,
                            "representations": int(row["representations"] or 0),
                            "providers": int(row["providers"] or 0),
                        }
                return result
        except (pymysql.err.OperationalError, pymysql.err.ProgrammingError):
            return {}
        finally:
            if conn is not None:
                conn.close()

    def get_work_with_representations(self, work_id: str) -> dict[str, object] | None:
        """Ficha de una obra del índice (por public_id o id numérico) + representaciones."""
        requested = work_id if work_id.startswith("index-") else f"index-{work_id}"
        work_ref = work_id[len("index-") :] if work_id.startswith("index-") else work_id
        conn = None
        try:
            conn = pymysql.connect(
                host=self._host,
                user=self._user,
                password=self._password,
                database=self._database,
                port=self._port,
                charset="utf8mb4",
                cursorclass=DictCursor,
                autocommit=True,
            )
            with conn.cursor() as cur:
                cur.execute(
                    "SELECT id, public_id, title, composer_name, person_id, catalogue, year, "
                    "instrumentation, source_count, updated_at "
                    "FROM index_works WHERE public_id = %s LIMIT 1",
                    (requested,),
                )
                work = cur.fetchone()
                if work is None and work_ref.isdigit():
                    # Compatibilidad con enlaces antiguos que usaban el id interno.
                    cur.execute(
                        "SELECT id, public_id, title, composer_name, person_id, catalogue, year, "
                        "instrumentation, source_count, updated_at "
                        "FROM index_works WHERE id = %s LIMIT 1",
                        (work_ref,),
                    )
                    work = cur.fetchone()
                if work is None and work_ref.isdigit():
                    # Mapa explícito de fusiones/migraciones (301): siempre prevalece sobre
                    # el fallback por resource_id, evitando devolver otra obra por colisión numérica.
                    try:
                        cur.execute(
                            "SELECT w.id, w.public_id, w.title, w.composer_name, w.person_id, "
                            "w.catalogue, w.year, w.instrumentation, w.source_count, w.updated_at "
                            "FROM legacy_index_map m "
                            "JOIN index_works w ON w.id = m.new_id "
                            "WHERE m.old_id = %s LIMIT 1",
                            (work_ref,),
                        )
                        work = cur.fetchone()
                    except (pymysql.err.OperationalError, pymysql.err.ProgrammingError):
                        work = None
                if work is None and work_ref.isdigit():
                    # Enlaces antiguos o de storage usan el id de recurso/representación.
                    cur.execute(
                        "SELECT work_id FROM index_representations "
                        "WHERE source_rep_id = %s OR resource_id = %s "
                        "ORDER BY (download_url IS NOT NULL) DESC, available DESC LIMIT 1",
                        (work_ref, work_ref),
                    )
                    legacy = cur.fetchone()
                    if legacy is not None:
                        cur.execute(
                            "SELECT id, public_id, title, composer_name, person_id, catalogue, year, "
                            "instrumentation, source_count, updated_at "
                            "FROM index_works WHERE id = %s LIMIT 1",
                            (str(legacy["work_id"]),),
                        )
                        work = cur.fetchone()
                if work is None:
                    return None
                internal_id = int(str(work.get("id") or 0))
                public_id = str(work.get("public_id") or f"index-{internal_id}")
                public_ref = public_id[len("index-") :] if public_id.startswith("index-") else public_id
                # La fuente primaria del compositor (music.dalitio.de) va primero.
                # `quality=100` la marca como preferente; el resto se ordena por
                # calidad y proveedor para que CPDL/IMSLP no la desplacen.
                cur.execute(
                    "SELECT provider, format, download_url, available, resource_id, title_provider, xml_title "
                    "FROM index_representations WHERE work_id = %s "
                    "ORDER BY (provider = 'dalitio') DESC, (provider = 'omr') DESC, quality DESC, provider, format, id",
                    (internal_id,),
                )
                rep_rows = cur.fetchall()
        except pymysql.err.OperationalError as exc:
            logger.warning("index provider: MySQL no disponible al leer la obra %s (%s)", work_id, exc)
            return None
        finally:
            if conn is not None:
                conn.close()
        representations = [
            {
                # Id determinista de la representación: base de `/representacion/<id>`.
                "id": (
                    f"idx-{public_ref}-"
                    f"{str(row.get('provider') or '')}-"
                    f"{int(str(row.get('resource_id') or 0))}-"
                    f"{str(row.get('format') or '')}"
                ),
                "provider": str(row.get("provider") or ""),
                "format": str(row.get("format") or ""),
                "title": str(row.get("title_provider") or row.get("xml_title") or "") or None,
                "url": str(row.get("download_url") or "") or None,
                "downloadable": bool(row.get("download_url"))
                and str(row.get("provider") or "") in ("omr", "mutopia"),
            }
            for row in rep_rows
        ]
        year = work.get("year")
        year_str = str(year or "").strip()
        stats = self._analytics_stats(str(internal_id))
        return {
            "work_id": public_id,
            "title": str(work.get("title") or ""),
            "composer": str(work.get("composer_name") or "") or None,
            "composer_id": str(work.get("person_id") or "") or None,
            "catalogue": str(work.get("catalogue") or "") or None,
            "year": int(year_str) if year_str.isdigit() else None,
            "instrumentation": str(work.get("instrumentation") or "") or None,
            "source_count": int(work.get("source_count") or 0),
            "updated_at": str(work.get("updated_at") or "") or None,
            "stats": stats,
            "representations": representations,
        }

    def get_work_with_representations_legacy(self, work_id: str) -> dict[str, object] | None:
        """Ficha de una obra del índice antiguo conservado en tablas legacy_*."""
        return self._get_legacy_work_with_representations(work_id)

    def _get_legacy_work_with_representations(self, work_id: str) -> dict[str, object] | None:
        """Ficha de una obra del índice (por `index-<id>` o `<id>`) + sus representaciones.

        Es la fuente de la página pública de obra (SEO): datos estables y sin búsqueda en
        vivo. Devuelve `None` si la obra no existe en el índice o MySQL no responde.
        """
        work_ref = work_id[len("index-") :] if work_id.startswith("index-") else work_id
        if not work_ref.isdigit():
            return None
        conn = None
        try:
            conn = pymysql.connect(
                host=self._host,
                user=self._user,
                password=self._password,
                database=self._database,
                port=self._port,
                charset="utf8mb4",
                cursorclass=DictCursor,
                autocommit=True,
            )
            with conn.cursor() as cur:
                cur.execute(
                "SELECT id, title, composer_name, person_id, catalogue, year, "
                "instrumentation, source_count, updated_at FROM legacy_index_works WHERE id = %s LIMIT 1",
                    (work_ref,),
                )
                work = cur.fetchone()
                if work is None and work_ref.isdigit():
                    # Enlaces antiguos o de storage usan el id de recurso/representación
                    # (p. ej. /obras/121355). Se resuelve al id del índice antes de fallar.
                    cur.execute(
                        "SELECT work_id FROM legacy_index_representations "
                        "WHERE source_rep_id = %s OR resource_id = %s "
                        "ORDER BY (download_url IS NOT NULL) DESC, available DESC LIMIT 1",
                        (work_ref, work_ref),
                    )
                    legacy = cur.fetchone()
                    if legacy is not None:
                        work_ref = str(legacy["work_id"])
                        cur.execute(
                            "SELECT id, title, composer_name, person_id, catalogue, year, "
                            "instrumentation, source_count, updated_at "
                            "FROM legacy_index_works WHERE id = %s LIMIT 1",
                            (work_ref,),
                        )
                        work = cur.fetchone()
                if work is None:
                    return None
                cur.execute(
                    "SELECT provider, format, download_url, available, resource_id, title_provider, xml_title "
                    "FROM legacy_index_representations WHERE work_id = %s "
                    "ORDER BY (provider = 'dalitio') DESC, (provider = 'omr') DESC, quality DESC, provider, format",
                    (work_ref,),
                )
                rep_rows = cur.fetchall()
        except (pymysql.err.OperationalError, pymysql.err.ProgrammingError) as exc:
            logger.warning("index provider: MySQL no disponible al leer la obra %s (%s)", work_id, exc)
            return None
        finally:
            if conn is not None:
                conn.close()
        representations = [
            {
                # Id determinista de la representación: base de `/representacion/<id>`.
                "id": (
                    f"idx-{int(str(work.get('id') or 0))}-"
                    f"{str(row.get('provider') or '')}-"
                    f"{int(str(row.get('resource_id') or 0))}-"
                    f"{str(row.get('format') or '')}"
                ),
                "provider": str(row.get("provider") or ""),
                "format": str(row.get("format") or ""),
                "title": str(row.get("title_provider") or row.get("xml_title") or "") or None,
                "url": str(row.get("download_url") or "") or None,
                "downloadable": bool(row.get("download_url"))
                and str(row.get("provider") or "") in ("omr", "mutopia"),
            }
            for row in rep_rows
        ]
        year = work.get("year")
        year_str = str(year or "").strip()
        stats = self._analytics_stats(str(work_ref))
        return {
            "work_id": f"index-{int(str(work.get('id') or 0))}",
            "title": str(work.get("title") or ""),
            "composer": str(work.get("composer_name") or "") or None,
            "composer_id": str(work.get("person_id") or "") or None,
            "catalogue": str(work.get("catalogue") or "") or None,
            "year": int(year_str) if year_str.isdigit() else None,
            "instrumentation": str(work.get("instrumentation") or "") or None,
            "source_count": int(work.get("source_count") or 0),
            "updated_at": str(work.get("updated_at") or "") or None,
            "stats": stats,
            "representations": representations,
        }

    def legacy_target_id(self, work_id: str) -> str | None:
        """Return the current index id mapped from an old id, if unambiguous."""
        work_ref = work_id[len("index-"):] if work_id.startswith("index-") else work_id
        if not work_ref.isdigit():
            return None
        conn = None
        try:
            conn = pymysql.connect(
                host=self._host,
                user=self._user,
                password=self._password,
                database=self._database,
                port=self._port,
                charset="utf8mb4",
                cursorclass=DictCursor,
                autocommit=True,
            )
            with conn.cursor() as cur:
                cur.execute(
                    "SELECT w.public_id FROM legacy_index_map m "
                    "JOIN index_works w ON w.id = m.new_id "
                    "WHERE m.old_id = %s LIMIT 1",
                    (work_ref,),
                )
                row = cur.fetchone()
                return str(row["public_id"]) if row and row.get("public_id") else None
        except (pymysql.err.OperationalError, pymysql.err.ProgrammingError) as exc:
            logger.warning("index provider: legacy map unavailable (%s)", exc)
            return None
        finally:
            if conn is not None:
                conn.close()

    def list_works_by_person(self, person_id: str, limit: int, offset: int) -> dict[str, object]:
        """Obras del índice de un compositor (`person_id`), paginadas y por título.

        Sustituye a la búsqueda en vivo en la página pública de compositor (SEO): las obras
        ya indexadas se sirven en milisegundos y de forma determinista.
        """
        if not person_id:
            return {"items": [], "total": 0}
        conn = None
        try:
            conn = pymysql.connect(
                host=self._host,
                user=self._user,
                password=self._password,
                database=self._database,
                port=self._port,
                charset="utf8mb4",
                cursorclass=DictCursor,
                autocommit=True,
            )
            with conn.cursor() as cur:
                cur.execute(
                    "SELECT COUNT(*) AS total FROM index_works WHERE person_id = %s",
                    (person_id,),
                )
                total_row = cur.fetchone()
                total = int(str(total_row["total"])) if total_row else 0
                cur.execute(
                    "SELECT i.id, i.public_id, i.title, i.catalogue, i.year, "
                    "(SELECT COUNT(*) FROM index_representations r WHERE r.work_id = i.id) "
                    "AS representations, "
                    "(SELECT COUNT(DISTINCT r.provider) FROM index_representations r "
                    "WHERE r.work_id = i.id) AS providers, "
                    "EXISTS(SELECT 1 FROM index_representations r WHERE r.work_id = i.id "
                    "AND r.provider = 'dalitio') AS has_dalitio "
                    "FROM index_works i "
                    "WHERE i.person_id = %s ORDER BY i.title LIMIT %s OFFSET %s",
                    (person_id, limit, offset),
                )
                rows = cur.fetchall()
        except pymysql.err.OperationalError as exc:
            logger.warning("index provider: MySQL no disponible al listar obras de %s (%s)", person_id, exc)
            return {"items": [], "total": 0}
        finally:
            if conn is not None:
                conn.close()
        items: list[dict[str, object]] = []
        for row in rows:
            year = str(row.get("year") or "").strip()
            items.append(
                {
                    "work_id": str(row.get("public_id") or f"index-{int(str(row.get('id') or 0))}"),
                    "title": str(row.get("title") or ""),
                    "catalogue": str(row.get("catalogue") or "") or None,
                    "year": int(year) if year.isdigit() else None,
                    "representations": int(str(row.get("representations") or 0)),
                    "providers": int(str(row.get("providers") or 0)),
                    "has_dalitio": bool(row.get("has_dalitio")),
                }
            )
        return {"items": items, "total": total}

    def count_works(self) -> int:
        """Número total de obras del índice (para dimensionar los sitemaps)."""
        conn = None
        try:
            conn = pymysql.connect(
                host=self._host,
                user=self._user,
                password=self._password,
                database=self._database,
                port=self._port,
                charset="utf8mb4",
                cursorclass=DictCursor,
                autocommit=True,
            )
            with conn.cursor() as cur:
                cur.execute("SELECT COUNT(*) AS total FROM index_works")
                row = cur.fetchone()
        except pymysql.err.OperationalError as exc:
            logger.warning("index provider: MySQL no disponible al contar obras (%s)", exc)
            return 0
        finally:
            if conn is not None:
                conn.close()
        return int(str(row["total"])) if row else 0

    def list_work_sitemap_entries(self, limit: int, offset: int) -> list[dict[str, object]]:
        """Página de obras para el sitemap: id, título y `updated_at` (lastmod).

        Orden estable por `id` para que la paginación del sitemap sea determinista.
        """
        conn = None
        try:
            conn = pymysql.connect(
                host=self._host,
                user=self._user,
                password=self._password,
                database=self._database,
                port=self._port,
                charset="utf8mb4",
                cursorclass=DictCursor,
                autocommit=True,
            )
            with conn.cursor() as cur:
                cur.execute(
                    "SELECT id, public_id, title, composer_name, updated_at FROM index_works "
                    "ORDER BY id LIMIT %s OFFSET %s",
                    (limit, offset),
                )
                rows = cur.fetchall()
        except pymysql.err.OperationalError as exc:
            logger.warning("index provider: MySQL no disponible al listar el sitemap (%s)", exc)
            return []
        finally:
            if conn is not None:
                conn.close()
        return [
            {
                "work_id": str(row.get("public_id") or f"index-{int(str(row.get('id') or 0))}"),
                "title": str(row.get("title") or ""),
                "composer": str(row.get("composer_name") or "") or None,
                "updated_at": str(row.get("updated_at") or "") or None,
            }
            for row in rows
        ]

    # --- sitemap curado (solo obras con metadatos de calidad) -----------------

    # Puntuación de "enriquecido": nº de campos ricos presentes. `genre_id=0` significa
    # "sin género" (lo escriben algunos proveedores), así que NO cuenta como presente.
    _SITEMAP_SCORE_EXPR = (
        "((composer_name IS NOT NULL AND composer_name <> '')"
        " + (catalogue IS NOT NULL AND catalogue <> '')"
        " + (year IS NOT NULL)"
        " + (instrumentation IS NOT NULL AND instrumentation <> '')"
        " + (genre_id IS NOT NULL AND genre_id <> 0))"
    )

    def _sitemap_curated(self) -> bool:
        """Modo del sitemap de obras: `curated` (defecto) o `all` (comportamiento antiguo)."""
        return os.environ.get("OSAP_SITEMAP_WORKS_MODE", "curated").strip().lower() != "all"

    def _sitemap_min_fields(self) -> int:
        raw = os.environ.get("OSAP_SITEMAP_WORKS_MIN_FIELDS", "3")
        try:
            return max(1, min(5, int(raw)))
        except ValueError:
            return 3

    def _sitemap_effective_total(self, pool_total: int) -> int:
        """Aplica cupo absoluto y crecimiento semanal opcional al total curado."""
        total = int(pool_total)
        cap_raw = os.environ.get("OSAP_SITEMAP_WORKS_LIMIT", "0").strip()
        if cap_raw.isdigit() and int(cap_raw) > 0:
            total = min(total, int(cap_raw))
        per_week_raw = os.environ.get("OSAP_SITEMAP_WORKS_PER_WEEK", "0").strip()
        if per_week_raw.isdigit() and int(per_week_raw) > 0:
            start_raw = os.environ.get("OSAP_SITEMAP_WORKS_START", "2026-11-17").strip()
            try:
                start = datetime.date.fromisoformat(start_raw)
            except ValueError:
                start = datetime.date(2026, 11, 17)
            weeks = max(0, (datetime.date.today() - start).days // 7)
            total = min(total, int(per_week_raw) * (weeks + 1))
        return max(0, total)

    def count_sitemap_works(self) -> int:
        """Total de obras para el sitemap (curado por defecto).

        Si `OSAP_SITEMAP_WORKS_MODE=all`, delega en `count_works` (todas). En modo curado
        cuenta solo las obras con `OSAP_SITEMAP_WORKS_MIN_FIELDS` campos ricos o más y
        aplica `OSAP_SITEMAP_WORKS_LIMIT` / `OSAP_SITEMAP_WORKS_PER_WEEK`.
        """
        if not self._sitemap_curated():
            return self.count_works()
        conn = None
        try:
            conn = pymysql.connect(
                host=self._host,
                user=self._user,
                password=self._password,
                database=self._database,
                port=self._port,
                charset="utf8mb4",
                cursorclass=DictCursor,
                autocommit=True,
            )
            with conn.cursor() as cur:
                cur.execute(
                    f"SELECT COUNT(*) AS total FROM index_works WHERE {self._SITEMAP_SCORE_EXPR} >= %s",
                    (self._sitemap_min_fields(),),
                )
                row = cur.fetchone()
        except pymysql.err.OperationalError as exc:
            logger.warning("index provider: MySQL no disponible al contar el sitemap curado (%s)", exc)
            return 0
        finally:
            if conn is not None:
                conn.close()
        pool = int(str(row["total"])) if row else 0
        return self._sitemap_effective_total(pool)

    def list_sitemap_works(self, limit: int, offset: int) -> list[dict[str, object]]:
        """Página del sitemap curado de obras (orden: más enriquecidas primero)."""
        if not self._sitemap_curated():
            return self.list_work_sitemap_entries(limit, offset)
        total = self.count_sitemap_works()
        if offset >= total:
            return []
        real_limit = min(int(limit), total - int(offset))
        if real_limit <= 0:
            return []
        conn = None
        try:
            conn = pymysql.connect(
                host=self._host,
                user=self._user,
                password=self._password,
                database=self._database,
                port=self._port,
                charset="utf8mb4",
                cursorclass=DictCursor,
                autocommit=True,
            )
            with conn.cursor() as cur:
                cur.execute(
                    "SELECT id, public_id, title, composer_name, updated_at, "
                    f"{self._SITEMAP_SCORE_EXPR} AS _score FROM index_works "
                    f"WHERE {self._SITEMAP_SCORE_EXPR} >= %s "
                    "ORDER BY _score DESC, updated_at DESC, id "
                    "LIMIT %s OFFSET %s",
                    (self._sitemap_min_fields(), real_limit, int(offset)),
                )
                rows = cur.fetchall()
        except pymysql.err.OperationalError as exc:
            logger.warning("index provider: MySQL no disponible al listar el sitemap curado (%s)", exc)
            return []
        finally:
            if conn is not None:
                conn.close()
        return [
            {
                "work_id": str(row.get("public_id") or f"index-{int(str(row.get('id') or 0))}"),
                "title": str(row.get("title") or ""),
                "composer": str(row.get("composer_name") or "") or None,
                "updated_at": str(row.get("updated_at") or "") or None,
            }
            for row in rows
        ]

    def list_recent_works(self, limit: int) -> list[dict[str, object]]:
        """Obras más recientes del índice (`updated_at` DESC) — alimenta la portada.

        `updated_at` se reescribe con `NOW()` en cada upsert del reindexado, así que refleja
        las incorporaciones/actualizaciones más recientes de todas las fuentes (CPDL, OMR,
        IMSLP…). El desempate por `id` DESC hace el orden determinista.
        """
        conn = None
        try:
            conn = pymysql.connect(
                host=self._host,
                user=self._user,
                password=self._password,
                database=self._database,
                port=self._port,
                charset="utf8mb4",
                cursorclass=DictCursor,
                autocommit=True,
            )
            with conn.cursor() as cur:
                cur.execute(
                    "SELECT id, public_id, title, composer_name, updated_at FROM index_works "
                    "ORDER BY updated_at DESC, id DESC LIMIT %s",
                    (limit,),
                )
                rows = cur.fetchall()
        except pymysql.err.OperationalError as exc:
            logger.warning("index provider: MySQL no disponible al listar novedades (%s)", exc)
            return []
        finally:
            if conn is not None:
                conn.close()
        return [
            {
                "work_id": str(row.get("public_id") or f"index-{int(str(row.get('id') or 0))}"),
                "title": str(row.get("title") or ""),
                "composer": str(row.get("composer_name") or "") or None,
                "updated_at": str(row.get("updated_at") or "") or None,
            }
            for row in rows
        ]

    def representations_for_title(
        self, title: str, composer: str | None = None
    ) -> list[dict[str, object]]:
        """Reps del índice para un título (+compositor) de osap-storage (enlace por título).

        Permite que una obra de storage muestre TODAS sus representaciones indexadas, no
        solo el recurso único que guarda storage.
        """
        title_tokens = [t for t in re.split(r"[\s,]+", title or "") if len(t) >= 3][:6]
        if not title_tokens:
            return []
        composer_tokens = [t for t in re.split(r"[\s,]+", composer or "") if len(t) >= 3][:4]
        try:
            conn = pymysql.connect(
                host=self._host,
                user=self._user,
                password=self._password,
                database=self._database,
                port=self._port,
                charset="utf8mb4",
                cursorclass=DictCursor,
                autocommit=True,
                connect_timeout=5,
                read_timeout=15,
            )
        except pymysql.err.OperationalError:
            return []
        try:
            with conn.cursor() as cur:
                if self._has_fulltext(conn):
                    # FULLTEXT: usa el índice y evita el full scan de index_representations
                    # (514k filas). MATCH cruza ambas columnas, así que la semántica por-campo
                    # se revalida abajo en Python (título en título, compositor en compositor).
                    tokens = " ".join(f"+{t}*" for t in (*title_tokens, *composer_tokens))
                    sql = (
                        "SELECT i.title, i.composer_name, i.instrumentation, r.provider, "
                        "r.format, r.download_url, r.title_provider, r.xml_title, "
                        "r.source_rep_id, r.resource_id "
                        "FROM index_works i "
                        "JOIN index_representations r ON r.work_id = i.id "
                        "WHERE MATCH(i.title, i.composer_name) AGAINST(%s IN BOOLEAN MODE) "
                        "AND r.download_url IS NOT NULL "
                        "ORDER BY r.provider, r.format LIMIT %s"
                    )
                    args: list[object] = [tokens, 200]
                else:
                    clauses = ["(" + " AND ".join(["i.title LIKE %s"] * len(title_tokens)) + ")"]
                    args = [f"%{token}%" for token in title_tokens]
                    for token in composer_tokens:
                        clauses.append("i.composer_name LIKE %s")
                        args.append(f"%{token}%")
                    sql = (
                        "SELECT w.title, w.composer_name, w.instrumentation, r.provider, "
                        "r.format, r.download_url, r.title_provider, r.xml_title "
                        "FROM (SELECT id, title, composer_name, instrumentation "
                        "FROM index_works i WHERE "
                        + " AND ".join(clauses)
                        + " LIMIT 500) w "
                        "JOIN index_representations r ON r.work_id = w.id "
                        "WHERE r.download_url IS NOT NULL "
                        "ORDER BY r.provider, r.format LIMIT %s"
                    )
                    args.append(200)
                cur.execute(sql, tuple(args))
                rows = cur.fetchall()
        except pymysql.err.OperationalError:
            return []
        finally:
            conn.close()
        title_low = [t.lower() for t in title_tokens]
        composer_low = [t.lower() for t in composer_tokens]

        def _is_representable(row: dict[str, object]) -> bool:
            row_title = str(row.get("title") or "").lower()
            row_composer = str(row.get("composer_name") or "").lower()
            return all(tok in row_title for tok in title_low) and all(
                tok in row_composer for tok in composer_low
            )

        license_map = self._licenses_for_resources(
            {
                int(str(row.get("resource_id") or 0))
                for row in rows
                if int(str(row.get("resource_id") or 0)) > 0
            }
        )
        return [
            {
                "provider": str(row["provider"]),
                "format": str(row["format"]),
                "download_url": str(row["download_url"]),
                "source_rep_id": str(row.get("source_rep_id") or ""),
                "resource_id": int(str(row.get("resource_id") or 0)),
                "title": str(
                    row.get("title_provider") or row.get("xml_title") or row.get("title") or ""
                ),
                "work_title": str(row.get("title") or ""),
                "composer": str(row.get("composer_name") or ""),
                "instrumentation": str(row.get("instrumentation") or ""),
                **(license_map.get(int(str(row.get("resource_id") or 0))) or {}),
            }
            for row in rows
            if _is_representable(row)
        ]

    def resolve(self, request: ResolveRequest) -> CandidateRepresentation | None:
        candidates = self.search(SearchRequest.from_resolve(request))
        return candidates[0] if candidates else None

    def download(
        self, candidate: CandidateRepresentation, output_format: OutputFormat | None = None
    ) -> AcquisitionResult:
        # El índice no descarga en vivo: las representaciones llevan download_url
        # (OMR/Mutopia) o view_url (IMSLP/MusicBrainz) y el API las sirve por redirect.
        raise ScoreResolutionError(f"Index candidate {candidate.candidate_id.value} is not downloadable")


def _build_sql(
    request: SearchRequest, max_results: int, use_fulltext: bool = False
) -> tuple[str | None, tuple[object, ...]]:
    """Construye la consulta al índice a partir de la SearchRequest.

    Devuelve (None, ()) si no hay términos utilizables (no conviene escanear 354k filas).
    El `query` libre matchea título O compositor; los campos explícitos (title, composer,
    catalogue) se aplican estrictamente sobre sus columnas. `voices` filtra por la faceta
    `index_work_voicings` (término exacto en mayúsculas).
    """
    title = (request.title or "").strip()
    composer = (request.composer or "").strip()
    catalogue = (request.catalogue or "").strip()
    free = (request.query or "").strip()
    genre_ids = tuple(sorted(set(request.genre_ids)))
    voices = tuple(
        dict.fromkeys(
            v.strip().upper() for v in (request.voices or ()) if v and v.strip()
        )
    )
    if not title and not composer and not catalogue and not free and not voices:
        return None, ()
    clauses: list[str] = []
    args: list[object] = []
    if title:
        clauses.append("i.title LIKE %s")
        args.append(f"%{title}%")
    if composer:
        # El pipeline canoniza el compositor ("Goldschmidt, Adalbert von"), que no casa
        # literalmente con `composer_name` ("Adalbert von Goldschmidt"). Se exige que
        # TODOS los tokens significativos (>=3) estén presentes, sin importar el orden.
        tokens = [t for t in re.split(r"[\s,]+", composer) if len(t) >= 3]
        if tokens:
            clauses.append("(" + " AND ".join(["i.composer_name LIKE %s"] * len(tokens)) + ")")
            args.extend(f"%{token}%" for token in tokens)
        else:
            clauses.append("i.composer_name LIKE %s")
            args.append(f"%{composer}%")
    if catalogue:
        cat_key = _catalogue_normalized(catalogue)
        clauses.append(
            "(i.catalogue LIKE %s OR i.catalogue_key LIKE %s OR i.catalogue_key LIKE %s OR i.catalogue LIKE %s)"
        )
        args.extend((f"%{catalogue}%", f"%{catalogue.lower()}%", f"%{cat_key}%", f"%{cat_key}%"))
    if free:
        m = _CATALOGUE_PREFIX_RE.search(free)
        key = _catalogue_normalized(m.group(0)) if m else ""
        variants = _catalogue_variants(free) if m else []
        is_pure_catalogue = False
        if m:
            rest = re.sub(r"(?i)[^a-z0-9]+", "", free.replace(m.group(1), "").replace(m.group(2), ""))
            is_pure_catalogue = not rest
        free_clauses: list[str] = []
        free_args: list[object] = []
        if is_pure_catalogue:
            # Query que ES un catálogo (ej. "K 618", "D 547", "BWV 232"): buscar por
            # catálogo normalizado y variantes del título, sin LIKE de texto libre
            # (prefijos cortos como K/D generan falsos positivos en título/compositor).
            if key:
                free_clauses.append("i.catalogue_key LIKE %s")
                free_args.append(f"%{key}%")
            for variant in variants:
                free_clauses.append("i.title LIKE %s")
                free_args.append(f"%{variant}%")
        else:
            # Query libre general (o texto + catálogo): matchea título/compositor y,
            # si lleva catálogo, también las variantes.
            #
            # FULLTEXT (si el índice existe): un único token >=3 chars sin catálogo
            # usa MATCH(title, composer_name) BOOLEAN con sufijo '*' -> usa índice, sin
            # full scan. Cualquier otro caso (multi-palabra, catálogo, token corto) cae
            # a LIKE (correcto, aunque full scan).
            free_tokens = free.split()
            tokens_ok = 1 <= len(free_tokens) <= 8 and all(len(t) >= 3 for t in free_tokens)
            if use_fulltext and tokens_ok and not key and not variants:
                # BOOLEAN con prefijo por token ('+ave* +verum*'): usa el índice FULLTEXT
                # (sin full scan). El proveedor revalida en Python (MATCH cruza ambas
                # columnas / es por palabra).
                free_clauses = ["MATCH(i.title, i.composer_name) AGAINST(%s IN BOOLEAN MODE)"]
                free_args = [" ".join(f"+{t}*" for t in free_tokens)]
            else:
                free_clauses = ["i.title LIKE %s", "i.composer_name LIKE %s"]
                free_args = [f"%{free}%", f"%{free}%"]
            if key:
                free_clauses.append("i.catalogue_key LIKE %s")
                free_args.append(f"%{key}%")
                for variant in variants:
                    free_clauses.append("i.title LIKE %s")
                    free_args.append(f"%{variant}%")
        clauses.append("(" + " OR ".join(free_clauses) + ")")
        args.extend(free_args)
    if genre_ids:
        placeholders = ", ".join(["%s"] * len(genre_ids))
        clauses.append(f"i.genre_id IN ({placeholders})")
        args.extend(genre_ids)
    if voices:
        # Formación vocal: término exacto (mayúsculas) contra la faceta del índice
        # (`index_work_voicings`). Solo las obras con voicing (CPDL) casan.
        placeholders = ", ".join(["%s"] * len(voices))
        clauses.append(
            "EXISTS (SELECT 1 FROM index_work_voicings iv "
            f"WHERE iv.work_id = i.id AND iv.term IN ({placeholders}))"
        )
        args.extend(voices)
    where = " AND ".join(clauses)
    providers = tuple(_INDEXED_PROVIDERS)
    if request.allowed_providers:
        allowed = {p.value for p in request.allowed_providers}
        # "index" = buscar en TODO el índice local (cualquier proveedor indexado, ya que
        # los candidatos llevan el provider real); cualquier otro nombre sí acota.
        if "index" not in allowed:
            providers = tuple(p for p in providers if p in allowed)
            if not providers:
                return None, ()
    sql = (
        "SELECT i.id, i.public_id, i.title, i.composer_name, i.catalogue, i.year, "
        "i.instrumentation, r.provider, r.format, r.download_url, r.available, r.quality, "
        "r.title_provider, r.xml_title, r.source_rep_id, r.resource_id "
        "FROM index_works i "
        "JOIN index_representations r ON r.work_id = i.id "
        f"WHERE {where} AND r.provider IN ({', '.join(['%s'] * len(providers))}) "
        "ORDER BY i.title LIMIT %s"
    )
    args.extend(providers)
    args.append(max_results)
    return sql, tuple(args)


def _row_to_candidate(
    row: dict[str, object], license_info: dict[str, Any] | None = None
) -> CandidateRepresentation:
    fmt = _FORMAT_BY_VALUE.get(str(row.get("format") or ""), OutputFormat.SCORE)
    provider = ProviderId(str(row.get("provider") or "index"))
    public_id = str(row.get("public_id") or f"index-{row['id']}")
    work_id = WorkId(public_id)
    composer = str(row.get("composer_name") or "") or None
    title = str(row.get("title") or "")
    if not composer or MetadataNormalizer.comparison_composer(composer) in ("", "anonymous"):
        extracted = MetadataNormalizer.composer_from_title(title)
        if extracted:
            composer = extracted
    catalogue = str(row.get("catalogue") or "") or None
    year = row.get("year")
    year_str = str(year or "").strip()
    creation_year = int(year_str) if year_str.isdigit() else None
    descriptor = WorkDescriptor(
        work_id=work_id,
        title=title,
        composer=composer,
        catalogue_number=catalogue,
        creation_year=creation_year,
    )
    url = str(row.get("download_url") or "") or None
    # OMR/Mutopia tienen fichero descargable (redirect 302 del storage/proveedor).
    # IMSLP/MusicBrainz guardan el permlink/página del registro -> view_url, sin fichero.
    pid = provider.value
    if pid in ("omr", "mutopia"):
        download_url = url
        view_url = None
        downloadable = bool(url)
    else:
        download_url = None
        view_url = url
        downloadable = False
    # `resource_id` en el candidate_id: sin él, varias ediciones/recursos del mismo work
    # y proveedor compartirían candidate_id y el agrupador los colapsaría.
    resource_id = int(str(row.get("resource_id") or 0))
    return CandidateRepresentation(
        candidate_id=CandidateId(f"{public_id}-{pid}-{resource_id}"),
        work_descriptor=descriptor,
        provider_id=provider,
        format=fmt,
        origin="index",
        license=(
            str(license_info["license"])
            if license_info and license_info.get("license")
            else None
        ),
        confidence=Confidence(0.7),
        download_url=download_url,
        view_url=view_url,
        downloadable=downloadable,
        public_domain=True,
        metadata={
            "indexed": True,
            "available": bool(row.get("available")),
            "source_rep_id": str(row.get("source_rep_id") or ""),
            "resource_id": resource_id,
            "representation_title": str(
                row.get("title_provider") or row.get("xml_title") or ""
            ),
            "composer": composer,
            "instrumentation": str(row.get("instrumentation") or "") or None,
            **(license_info or {}),
        },
    )
