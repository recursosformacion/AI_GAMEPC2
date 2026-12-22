"""Almacén SQLite ligero para estadísticas locales de visitas (cookieless).

Registra visitas de los distintos puntos de entrada del ecosistema OSAP
(`app`, `blog`, `chorus`, `web`) sin cookies ni almacenamiento de IPs:
- Visitantes únicos diarios mediante hash SHA-256 con sal diaria rotativa.
- País desde cabecera Cloudflare `CF-IPCountry`.
- Origen / referrer normalizado (directo, buscadores, redes, cross-site).
- Clasificación de dispositivo y filtrado de bots.
- Retención automática (95 días).
"""

from __future__ import annotations

import hashlib
import os
import re
import secrets
import sqlite3
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

VALID_SITES = frozenset({"app", "blog", "chorus", "web"})
SITE_OWN_HOSTS: dict[str, set[str]] = {
    "app": {"app.openmusicrepository.com", "osap-app", "localhost", "127.0.0.1"},
    "blog": {"blog.openmusicrepository.com"},
    "chorus": {"chorus.openmusicrepository.com", "chorus-app"},
    "web": {"openmusicrepository.com", "www.openmusicrepository.com"},
}

_BOT_RE = re.compile(
    r"(bot|crawler|spider|slurp|bingpreview|duckduckbot|yandex|baidu|"
    r"gptbot|claudebot|anthropic-ai|perplexitybot|bytespider|ccbot|"
    r"ahrefs|semrush|mj12bot|dotbot|petalbot|facebookexternalhit|"
    r"whatsapp|telegrambot|twitterbot|linkedinbot|discordbot|"
    r"headless|lighthouse|pagespeed|gtmetrix|pingdom|uptimerobot|"
    r"python-requests|python-urllib|httpx|aiohttp|curl/|wget/|go-http-client|libwww)",
    re.IGNORECASE,
)
_TABLET_RE = re.compile(r"(ipad|tablet|playbook|silk|kindle)", re.IGNORECASE)
_MOBILE_RE = re.compile(r"(mobile|android|iphone|ipod|blackberry|opera mini|iemobile)", re.IGNORECASE)
_LANG_RE = re.compile(r"^[a-z]{2}")
_COUNTRY_RE = re.compile(r"^[A-Z]{2}$")


def _utc_now() -> str:
    return datetime.now(UTC).isoformat()


def _utc_day(offset_days: int = 0) -> str:
    return (datetime.now(UTC) + timedelta(days=offset_days)).strftime("%Y-%m-%d")


def normalize_site(raw: str | None) -> str:
    val = (raw or "app").strip().lower()
    return val if val in VALID_SITES else "app"


def normalize_path(raw: str | None) -> str:
    val = (raw or "/").strip()
    if not val:
        return "/"
    # Si llega una URL completa, quedarse solo con el path
    if "://" in val:
        val = urlparse(val).path or "/"
    # Quitar querystring y fragmento
    val = val.split("?", 1)[0].split("#", 1)[0].strip()
    if not val.startswith("/"):
        val = "/" + val
    val = re.sub(r"/{2,}", "/", val)
    if len(val) > 1 and val.endswith("/"):
        val = val[:-1]
    return val[:160]


def normalize_country(raw: str | None) -> str:
    val = (raw or "").strip().upper()
    if val in {"XX", "T1", ""}:
        return "--"
    if _COUNTRY_RE.match(val):
        return val
    return "--"


def normalize_referrer(raw: str | None, site: str) -> str:
    val = (raw or "").strip()
    if not val:
        return "direct"
    if "://" not in val:
        val = "https://" + val
    try:
        host = (urlparse(val).hostname or "").strip().lower()
    except Exception:
        return "direct"
    if not host:
        return "direct"
    if host.startswith("www."):
        host = host[4:]

    # Auto-referrer dentro del mismo sitio -> direct
    if host in SITE_OWN_HOSTS.get(site, set()):
        return "direct"

    # Agrupar buscadores y redes conocidas
    if host == "google.com" or host.startswith("google.") or ".google." in host:
        return "google"
    if host == "bing.com" or host.endswith(".bing.com"):
        return "bing"
    if host == "duckduckgo.com" or host.endswith(".duckduckgo.com"):
        return "duckduckgo"
    if host == "yahoo.com" or host.endswith(".yahoo.com"):
        return "yahoo"
    if host.startswith("yandex.") or ".yandex." in host:
        return "yandex"
    if host == "ecosia.org" or host.endswith(".ecosia.org"):
        return "ecosia"
    if host == "qwant.com" or host.endswith(".qwant.com"):
        return "qwant"
    if host in {"t.co", "x.com", "twitter.com"} or host.endswith(".twitter.com"):
        return "x.com"
    if host == "facebook.com" or host.endswith(".facebook.com") or host == "fb.com":
        return "facebook"
    if host == "instagram.com" or host.endswith(".instagram.com"):
        return "instagram"
    if host == "youtube.com" or host.endswith(".youtube.com") or host == "youtu.be":
        return "youtube"
    if host == "linkedin.com" or host.endswith(".linkedin.com") or host == "lnkd.in":
        return "linkedin"
    if host == "whatsapp.com" or host.endswith(".whatsapp.com"):
        return "whatsapp"
    if host == "t.me" or host.endswith(".telegram.org"):
        return "telegram"
    if host in {"chatgpt.com", "chat.openai.com"}:
        return "chatgpt"
    if host == "perplexity.ai" or host.endswith(".perplexity.ai"):
        return "perplexity"

    return host[:100]


def classify_ua(user_agent: str | None, screen_w: int | None = None) -> tuple[str, bool]:
    ua = (user_agent or "").strip()
    if not ua or _BOT_RE.search(ua):
        return ("bot", True)
    if _TABLET_RE.search(ua):
        return ("tablet", False)
    if _MOBILE_RE.search(ua):
        return ("mobile", False)
    if screen_w is not None and 0 < screen_w < 768:
        return ("mobile", False)
    if screen_w is not None and 768 <= screen_w <= 1024:
        return ("tablet", False)
    return ("desktop", False)


def normalize_lang(body_lang: str | None, accept_language: str | None) -> str:
    for candidate in (body_lang, accept_language):
        if not candidate:
            continue
        first = candidate.split(",", 1)[0].split(";", 1)[0].strip().lower()
        m = _LANG_RE.match(first)
        if m:
            return m.group(0)
    return "--"


class VisitStatsStore:
    """Persistencia SQLite ligera para analítica local de visitas (sin cookies ni PII)."""

    def __init__(self, db_path: Path | None = None, *, salt: str | None = None) -> None:
        env_path = os.getenv("OSAP_VISITS_DB_PATH")
        self.db_path = db_path or (Path(env_path) if env_path else Path("data/visit_stats.db"))
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self._salt = salt or os.getenv("OSAP_VISITS_SALT") or secrets.token_hex(16)
        self._writes_since_prune = 0
        self._init_schema()

    def _connect(self) -> sqlite3.Connection:
        conn = sqlite3.connect(self.db_path, timeout=5.0)
        conn.row_factory = sqlite3.Row
        return conn

    def _init_schema(self) -> None:
        with self._connect() as conn:
            conn.executescript(
                """
                PRAGMA journal_mode=WAL;
                CREATE TABLE IF NOT EXISTS visit_events (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    day_utc TEXT NOT NULL,
                    created_at TEXT NOT NULL,
                    site TEXT NOT NULL,
                    path TEXT NOT NULL,
                    visitor_hash TEXT NOT NULL,
                    country TEXT NOT NULL,
                    referrer TEXT NOT NULL,
                    device TEXT NOT NULL,
                    lang TEXT NOT NULL,
                    is_bot INTEGER NOT NULL DEFAULT 0
                );
                CREATE INDEX IF NOT EXISTS idx_visits_day_site ON visit_events(day_utc, site);
                CREATE INDEX IF NOT EXISTS idx_visits_day_bot ON visit_events(day_utc, is_bot);
                """
            )

    def _visitor_hash(self, day_utc: str, client_ip: str, user_agent: str) -> str:
        raw = f"{day_utc}|{self._salt}|{client_ip}|{user_agent}".encode("utf-8", errors="ignore")
        return hashlib.sha256(raw).hexdigest()[:16]

    def record_visit(
        self,
        *,
        site: str | None,
        path: str | None,
        referrer: str | None,
        client_ip: str,
        user_agent: str | None,
        country: str | None = None,
        lang: str | None = None,
        accept_language: str | None = None,
        screen_w: int | None = None,
        day_utc: str | None = None,
    ) -> dict[str, Any]:
        norm_site = normalize_site(site)
        norm_path = normalize_path(path)
        norm_country = normalize_country(country)
        norm_referrer = normalize_referrer(referrer, norm_site)
        device, is_bot = classify_ua(user_agent, screen_w)
        norm_lang = normalize_lang(lang, accept_language)
        day = day_utc or _utc_day()
        now = _utc_now()
        vhash = self._visitor_hash(day, client_ip or "", user_agent or "")

        with self._connect() as conn:
            conn.execute(
                """
                INSERT INTO visit_events
                    (day_utc, created_at, site, path, visitor_hash, country, referrer, device, lang, is_bot)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    day,
                    now,
                    norm_site,
                    norm_path,
                    vhash,
                    norm_country,
                    norm_referrer,
                    device,
                    norm_lang,
                    1 if is_bot else 0,
                ),
            )
            self._writes_since_prune += 1
            if self._writes_since_prune >= 500:
                self._writes_since_prune = 0
                cutoff = _utc_day(-95)
                conn.execute("DELETE FROM visit_events WHERE day_utc < ?", (cutoff,))

        return {
            "day_utc": day,
            "site": norm_site,
            "path": norm_path,
            "country": norm_country,
            "referrer": norm_referrer,
            "device": device,
            "lang": norm_lang,
            "is_bot": is_bot,
        }

    def summary(
        self,
        *,
        days: int = 30,
        site: str | None = None,
        include_bots: bool = False,
    ) -> dict[str, Any]:
        clamped_days = max(1, min(90, int(days)))
        to_day = _utc_day(0)
        from_day = _utc_day(-(clamped_days - 1))
        site_filter = site.strip().lower() if site and site.strip().lower() in VALID_SITES else None

        where_parts = ["day_utc >= ?", "day_utc <= ?"]
        params: list[Any] = [from_day, to_day]
        if site_filter:
            where_parts.append("site = ?")
            params.append(site_filter)
        if not include_bots:
            where_parts.append("is_bot = 0")
        where_sql = " AND ".join(where_parts)

        bot_where_parts = ["day_utc >= ?", "day_utc <= ?", "is_bot = 1"]
        bot_params: list[Any] = [from_day, to_day]
        if site_filter:
            bot_where_parts.append("site = ?")
            bot_params.append(site_filter)
        bot_where_sql = " AND ".join(bot_where_parts)

        site_global_where = ["day_utc >= ?", "day_utc <= ?"]
        site_global_params: list[Any] = [from_day, to_day]
        if not include_bots:
            site_global_where.append("is_bot = 0")
        site_global_sql = " AND ".join(site_global_where)

        with self._connect() as conn:
            tot = conn.execute(
                f"SELECT COUNT(*) AS pv, COUNT(DISTINCT visitor_hash) AS uv "
                f"FROM visit_events WHERE {where_sql}",
                params,
            ).fetchone()

            today_row = conn.execute(
                f"SELECT COUNT(*) AS pv, COUNT(DISTINCT visitor_hash) AS uv "
                f"FROM visit_events WHERE {where_sql} AND day_utc = ?",
                [*params, to_day],
            ).fetchone()

            bot_row = conn.execute(
                f"SELECT COUNT(*) AS pv FROM visit_events WHERE {bot_where_sql}",
                bot_params,
            ).fetchone()

            by_site_rows = conn.execute(
                f"SELECT site, COUNT(*) AS pv, COUNT(DISTINCT visitor_hash) AS uv "
                f"FROM visit_events WHERE {site_global_sql} "
                f"GROUP BY site ORDER BY pv DESC",
                site_global_params,
            ).fetchall()

            by_day_rows = conn.execute(
                f"SELECT day_utc AS day, COUNT(*) AS pv, COUNT(DISTINCT visitor_hash) AS uv "
                f"FROM visit_events WHERE {where_sql} "
                f"GROUP BY day_utc ORDER BY day_utc ASC",
                params,
            ).fetchall()
            day_map = {r["day"]: (int(r["pv"]), int(r["uv"])) for r in by_day_rows}
            by_day = []
            for offset in range(-(clamped_days - 1), 1):
                d = _utc_day(offset)
                pv, uv = day_map.get(d, (0, 0))
                by_day.append({"day": d, "pageviews": pv, "unique_visitors": uv})

            by_country = [
                {
                    "country": str(r["country"]),
                    "pageviews": int(r["pv"]),
                    "unique_visitors": int(r["uv"]),
                }
                for r in conn.execute(
                    f"SELECT country, COUNT(*) AS pv, COUNT(DISTINCT visitor_hash) AS uv "
                    f"FROM visit_events WHERE {where_sql} "
                    f"GROUP BY country ORDER BY pv DESC LIMIT 15",
                    params,
                ).fetchall()
            ]

            by_referrer = [
                {
                    "referrer": str(r["referrer"]),
                    "pageviews": int(r["pv"]),
                    "unique_visitors": int(r["uv"]),
                }
                for r in conn.execute(
                    f"SELECT referrer, COUNT(*) AS pv, COUNT(DISTINCT visitor_hash) AS uv "
                    f"FROM visit_events WHERE {where_sql} "
                    f"GROUP BY referrer ORDER BY pv DESC LIMIT 15",
                    params,
                ).fetchall()
            ]

            by_path = [
                {
                    "site": str(r["site"]),
                    "path": str(r["path"]),
                    "pageviews": int(r["pv"]),
                    "unique_visitors": int(r["uv"]),
                }
                for r in conn.execute(
                    f"SELECT site, path, COUNT(*) AS pv, COUNT(DISTINCT visitor_hash) AS uv "
                    f"FROM visit_events WHERE {where_sql} "
                    f"GROUP BY site, path ORDER BY pv DESC LIMIT 20",
                    params,
                ).fetchall()
            ]

            by_device = [
                {
                    "device": str(r["device"]),
                    "pageviews": int(r["pv"]),
                    "unique_visitors": int(r["uv"]),
                }
                for r in conn.execute(
                    f"SELECT device, COUNT(*) AS pv, COUNT(DISTINCT visitor_hash) AS uv "
                    f"FROM visit_events WHERE {where_sql} "
                    f"GROUP BY device ORDER BY pv DESC",
                    params,
                ).fetchall()
            ]

            by_lang = [
                {
                    "lang": str(r["lang"]),
                    "pageviews": int(r["pv"]),
                    "unique_visitors": int(r["uv"]),
                }
                for r in conn.execute(
                    f"SELECT lang, COUNT(*) AS pv, COUNT(DISTINCT visitor_hash) AS uv "
                    f"FROM visit_events WHERE {where_sql} "
                    f"GROUP BY lang ORDER BY pv DESC LIMIT 10",
                    params,
                ).fetchall()
            ]

            recent = [
                {
                    "created_at": str(r["created_at"]),
                    "site": str(r["site"]),
                    "path": str(r["path"]),
                    "country": str(r["country"]),
                    "referrer": str(r["referrer"]),
                    "device": str(r["device"]),
                    "lang": str(r["lang"]),
                }
                for r in conn.execute(
                    f"SELECT created_at, site, path, country, referrer, device, lang "
                    f"FROM visit_events WHERE {where_sql} "
                    f"ORDER BY id DESC LIMIT 20",
                    params,
                ).fetchall()
            ]

        return {
            "period": {
                "days": clamped_days,
                "from_day": from_day,
                "to_day": to_day,
                "site": site_filter or "all",
                "include_bots": include_bots,
            },
            "totals": {
                "pageviews": int(tot["pv"]) if tot else 0,
                "unique_visitors": int(tot["uv"]) if tot else 0,
                "today_pageviews": int(today_row["pv"]) if today_row else 0,
                "today_unique": int(today_row["uv"]) if today_row else 0,
                "bot_pageviews": int(bot_row["pv"]) if bot_row else 0,
            },
            "by_site": [
                {
                    "site": str(r["site"]),
                    "pageviews": int(r["pv"]),
                    "unique_visitors": int(r["uv"]),
                }
                for r in by_site_rows
            ],
            "by_day": by_day,
            "by_country": by_country,
            "by_referrer": by_referrer,
            "by_path": by_path,
            "by_device": by_device,
            "by_lang": by_lang,
            "recent": recent,
        }
