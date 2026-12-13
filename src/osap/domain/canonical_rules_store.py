# ruff: noqa: E501
"""Almacén central de reglas canónicas y léxico musical (`osap_storage.canonical_rules`).

Lee las reglas activas desde la BD (`osap_storage.canonical_rules`) al primer acceso
y las cachea en memoria. Si no hay conexión a BD (por ejemplo en pruebas unitarias
offline), usa la semilla embebida equivalente para mantener determinismo sin depender
de carpetas YAML en disco.
"""

from __future__ import annotations

import json
import logging
import os
import tomllib
from functools import lru_cache
from pathlib import Path
from typing import Any

_LOGGER = logging.getLogger(__name__)
_ROOT = Path(__file__).resolve().parents[3]

# Semilla determinista para ejecución offline / tests unitarios sin BD.
_DEFAULT_ROWS: tuple[tuple[str, str, str, str | None], ...] = (
    ('catalogue_aliases', 'KV', 'KV', None),
    ('catalogue_aliases', 'K', 'KV', None),
    ('catalogue_aliases', 'K.', 'KV', None),
    ('catalogue_aliases', 'Köchel', 'KV', None),
    ('catalogue_aliases', 'Koechel', 'KV', None),
    ('catalogue_aliases', 'Köch.', 'KV', None),
    ('catalogue_aliases', 'Köch. Ver. No.', 'KV', None),
    ('catalogue_aliases', 'Köch. Ver. No', 'KV', None),
    ('catalogue_aliases', 'Koechel Verzeichnis', 'KV', None),
    ('catalogue_aliases', 'Köchel Verzeichnis', 'KV', None),
    ('catalogue_aliases', 'BWV', 'BWV', None),
    ('catalogue_aliases', 'Bwv', 'BWV', None),
    ('catalogue_aliases', 'Bach-Werke-Verzeichnis', 'BWV', None),
    ('composer_aliases', 'Wolfgang Amadeus Mozart', 'Wolfgang Amadeus Mozart', '{"confidence": 0.95}'),
    ('composer_aliases', 'W. A. Mozart', 'Wolfgang Amadeus Mozart', '{"confidence": 0.95}'),
    ('composer_aliases', 'W.A.Mozart', 'Wolfgang Amadeus Mozart', '{"confidence": 0.95}'),
    ('composer_aliases', 'W A Mozart', 'Wolfgang Amadeus Mozart', '{"confidence": 0.95}'),
    ('composer_aliases', 'Wolfgang A. Mozart', 'Wolfgang Amadeus Mozart', '{"confidence": 0.95}'),
    ('composer_aliases', 'Wolfg. Amad. Mozart', 'Wolfgang Amadeus Mozart', '{"confidence": 0.95}'),
    ('composer_aliases', 'Wolfgang Amadé Mozart', 'Wolfgang Amadeus Mozart', '{"confidence": 0.95}'),
    ('composer_aliases', 'W. A. MORZART', 'Wolfgang Amadeus Mozart', '{"confidence": 0.95}'),
    ('composer_aliases', 'W.A.MORZART', 'Wolfgang Amadeus Mozart', '{"confidence": 0.95}'),
    ('composer_aliases', 'Mozart', 'Wolfgang Amadeus Mozart', '{"confidence": 0.95}'),
    ('composer_aliases', 'Mozart, W. A.', 'Wolfgang Amadeus Mozart', '{"confidence": 0.95}'),
    ('composer_aliases', 'Johann Sebastian Bach', 'Johann Sebastian Bach', '{"confidence": 0.9}'),
    ('composer_aliases', 'J. S. Bach', 'Johann Sebastian Bach', '{"confidence": 0.9}'),
    ('composer_aliases', 'J.S. Bach', 'Johann Sebastian Bach', '{"confidence": 0.9}'),
    ('composer_aliases', 'JS Bach', 'Johann Sebastian Bach', '{"confidence": 0.9}'),
    ('language_aliases', 'Symphony', 'Symphony', None),
    ('language_aliases', 'Sinfonie', 'Symphony', None),
    ('language_aliases', 'Sinfonía', 'Symphony', None),
    ('language_aliases', 'Symphonie', 'Symphony', None),
    ('language_aliases', 'Sinfonia', 'Symphony', None),
    ('numbering_aliases', 'No.', 'No.', None),
    ('numbering_aliases', 'Nr.', 'No.', None),
    ('numbering_aliases', 'Nº', 'No.', None),
    ('numbering_aliases', 'Number', 'No.', None),
    ('numbering_aliases', 'Num.', 'No.', None),
    ('genre_map', 'anthem', 'Anthem', None),
    ('genre_map', 'cantata', 'Cantata', None),
    ('genre_map', 'choral', 'Choral', None),
    ('genre_map', 'chorale', 'Chorale', None),
    ('genre_map', 'concerto', 'Concerto', None),
    ('genre_map', 'hymn', 'Hymn', None),
    ('genre_map', 'hymne', 'Hymn', None),
    ('genre_map', 'lied', 'Lied', None),
    ('genre_map', 'mass', 'Mass', None),
    ('genre_map', 'messe', 'Mass', None),
    ('genre_map', 'missa', 'Mass', None),
    ('genre_map', 'motet', 'Motet', None),
    ('genre_map', 'motete', 'Motet', None),
    ('genre_map', 'nocturne', 'Nocturne', None),
    ('genre_map', 'opera', 'Opera', None),
    ('genre_map', 'overture', 'Overture', None),
    ('genre_map', 'requiem', 'Requiem', None),
    ('genre_map', 'sinfonie', 'Symphony', None),
    ('genre_map', 'sonata', 'Sonata', None),
    ('genre_map', 'song', 'Song', None),
    ('genre_map', 'symphony', 'Symphony', None),
    ('voice_patterns', 'SATB', 'SATB', '{"flags": 2}'),
    ('voice_patterns', 'SSA', '\\bSSA\\b', '{"flags": 2}'),
    ('voice_patterns', 'TTBB', 'TTBB', '{"flags": 2}'),
    ('voice_patterns', 'TTB', '\\bTTB\\b', '{"flags": 2}'),
    ('voice_patterns', 'SAB', '\\bSAB\\b', '{"flags": 2}'),
    ('voice_patterns', 'SSAATTBB', 'SSAATTBB', '{"flags": 2}'),
    ('transliteration', 'а', 'a', None),
    ('transliteration', 'б', 'b', None),
    ('transliteration', 'в', 'v', None),
    ('transliteration', 'г', 'g', None),
    ('transliteration', 'д', 'd', None),
    ('transliteration', 'е', 'e', None),
    ('transliteration', 'ё', 'yo', None),
    ('transliteration', 'ж', 'zh', None),
    ('transliteration', 'з', 'z', None),
    ('transliteration', 'и', 'i', None),
    ('transliteration', 'й', 'y', None),
    ('transliteration', 'к', 'k', None),
    ('transliteration', 'л', 'l', None),
    ('transliteration', 'м', 'm', None),
    ('transliteration', 'н', 'n', None),
    ('transliteration', 'о', 'o', None),
    ('transliteration', 'п', 'p', None),
    ('transliteration', 'р', 'r', None),
    ('transliteration', 'с', 's', None),
    ('transliteration', 'т', 't', None),
    ('transliteration', 'у', 'u', None),
    ('transliteration', 'ф', 'f', None),
    ('transliteration', 'х', 'kh', None),
    ('transliteration', 'ц', 'ts', None),
    ('transliteration', 'ч', 'ch', None),
    ('transliteration', 'ш', 'sh', None),
    ('transliteration', 'щ', 'shch', None),
    ('transliteration', 'ъ', '', None),
    ('transliteration', 'ы', 'y', None),
    ('transliteration', 'ь', '', None),
    ('transliteration', 'э', 'e', None),
    ('transliteration', 'ю', 'yu', None),
    ('transliteration', 'я', 'ya', None),
    ('transliteration', 'А', 'A', None),
    ('transliteration', 'Б', 'B', None),
    ('transliteration', 'В', 'V', None),
    ('transliteration', 'Г', 'G', None),
    ('transliteration', 'Д', 'D', None),
    ('transliteration', 'Е', 'E', None),
    ('transliteration', 'Ё', 'Yo', None),
    ('transliteration', 'Ж', 'Zh', None),
    ('transliteration', 'З', 'Z', None),
    ('transliteration', 'И', 'I', None),
    ('transliteration', 'Й', 'Y', None),
    ('transliteration', 'К', 'K', None),
    ('transliteration', 'Л', 'L', None),
    ('transliteration', 'М', 'M', None),
    ('transliteration', 'Н', 'N', None),
    ('transliteration', 'О', 'O', None),
    ('transliteration', 'П', 'P', None),
    ('transliteration', 'Р', 'R', None),
    ('transliteration', 'С', 'S', None),
    ('transliteration', 'Т', 'T', None),
    ('transliteration', 'У', 'U', None),
    ('transliteration', 'Ф', 'F', None),
    ('transliteration', 'Х', 'Kh', None),
    ('transliteration', 'Ц', 'Ts', None),
    ('transliteration', 'Ч', 'Ch', None),
    ('transliteration', 'Ш', 'Sh', None),
    ('transliteration', 'Щ', 'Shch', None),
    ('transliteration', 'Ъ', '', None),
    ('transliteration', 'Ы', 'Y', None),
    ('transliteration', 'Ь', '', None),
    ('transliteration', 'Э', 'E', None),
    ('transliteration', 'Ю', 'Yu', None),
    ('transliteration', 'Я', 'Ya', None),
    ('lexicon_meta', 'identity_categories', '["catalogue", "forms", "opus", "opus_prefixes", "work_number"]', None),
    ('lexicon_meta', 'sublevel_categories', '["movements", "movemets"]', None),
    ('lexicon_meta', 'descriptive_categories', '["arrangement", "edition", "genres", "instrumentation", "instruments", "languages", "liturgical", "notes", "performing_forces", "phrases", "voices"]', None),
    ('lexicon_meta', 'stopwords', '["a", "accurate", "alto", "an", "and", "arr", "arrangement", "arrangements", "assai", "aus", "autograph", "avec", "bass", "bwv", "by", "che", "choir", "chorus", "clean", "complete", "con", "copy", "corrected", "d", "das", "de", "del", "della", "dem", "den", "der", "des", "di", "die", "digital", "digitally", "domain", "draft", "du", "dur", "e", "edition", "ein", "eine", "einen", "el", "et", "facsimile", "flat", "for", "from", "gli", "hob", "holograph", "il", "image", "images", "improved", "imslp", "in", "introduction", "k", "kv", "la", "le", "les", "lo", "los", "maj", "major", "manuscript", "mi", "min", "minor", "modern", "moll", "more", "movement", "movt", "mvmt", "new", "no", "non", "nr", "nº", "of", "on", "op", "opus", "opus_number", "orch", "orchestra", "original", "para", "per", "photocopy", "più", "pt", "public", "que", "reprint", "reprinted", "reprise", "reproduction", "revised", "revision", "rv", "sab", "sans", "satb", "scan", "scanned", "se", "sharp", "si", "solo", "soprano", "source", "ssa", "string", "strings", "sur", "tenor", "than", "the", "to", "transcript", "transcription", "ttbb", "un", "una", "und", "urtext", "version", "versions", "von", "wie", "will", "wip", "with", "woo", "y", "zu"]', None),
    ('lexicon_meta', 'proper_names', '["allegri", "amadeus", "anton", "antonio", "bach", "beethoven", "bizet", "brahms", "bruckner", "byrd", "cabezón", "charles", "chopin", "clara", "claudio", "da", "debussy", "desprez", "dowland", "faure", "fauré", "felix", "franz", "frederic", "frideric", "georg", "gesualdo", "gibbons", "giovanni", "giuseppe", "gounod", "guerrero", "haendel", "handel", "haydn", "johann", "johannes", "john", "joseph", "josquin", "js", "lasso", "leopold", "ludwig", "luis", "mahler", "mendelssohn", "monteverdi", "morales", "mozart", "nannerl", "nicolaus", "pachelbel", "palestrina", "pierluigi", "prokofiev", "purcell", "rachmaninoff", "ravel", "robert", "rutter", "saint-saëns", "satie", "schubert", "schumann", "sebastian", "shostakovich", "simrock", "strauss", "süßmayr", "tallis", "tchaikovsky", "thomas", "tomas", "tomkins", "tomás", "van", "verdi", "victoria", "vivaldi", "w", "wa", "wagner", "william", "wolfgang", "xaver"]', None),
    ('lexicon_meta', 'provider_words', '["api", "com", "cpdl", "github", "imslp", "local", "mid", "midi", "muse", "musescore", "musicxml", "net", "open-score", "open_score", "openscore", "org", "pdf", "petrucci", "score", "wiki", "xml", "youtube", "zenodo"]', None),
    ('lexicon_meta', 'catalogue_prefixes', '["bwv", "d", "h", "hob", "hoboken", "hodie", "k", "koechel", "kv", "köchel", "mq", "op", "opus", "rv", "s", "schw", "t", "woo", "wq"]', None),
    ('lexicon_meta', 'numbering_regex', '{"pattern": "(?:[ivxlcdm]{1,6}|[0-9]+(?:st|nd|rd|th)|nd|rd|st|th)$", "flags": 2}', None),
    ('lexicon_term', 'didattica', 'arrangement', None),
    ('lexicon_term', 'symphony', 'forms', None),
    ('lexicon_term', 'sonata', 'forms', None),
    ('lexicon_term', 'concerto', 'forms', None),
    ('lexicon_term', 'quartet', 'forms', None),
    ('lexicon_term', 'quintet', 'forms', None),
    ('lexicon_term', 'trio', 'forms', None),
    ('lexicon_term', 'mass', 'forms', None),
    ('lexicon_term', 'requiem', 'forms', None),
    ('lexicon_term', 'motet', 'forms', None),
    ('lexicon_term', 'cantata', 'forms', None),
    ('lexicon_term', 'fantasia', 'forms', None),
    ('lexicon_term', 'fugue', 'forms', None),
    ('lexicon_term', 'variations', 'forms', None),
    ('lexicon_term', 'dances', 'forms', None),
    ('lexicon_term', 'game', 'forms', None),
    ('lexicon_term', 'polonaise', 'forms', None),
    ('lexicon_term', 'piece', 'forms', None),
    ('lexicon_term', 'piano', 'instruments', None),
    ('lexicon_term', 'violin', 'instruments', None),
    ('lexicon_term', 'viola', 'instruments', None),
    ('lexicon_term', 'cello', 'instruments', None),
    ('lexicon_term', 'clarinet', 'instruments', None),
    ('lexicon_term', 'flute', 'instruments', None),
    ('lexicon_term', 'oboe', 'instruments', None),
    ('lexicon_term', 'bassoon', 'instruments', None),
    ('lexicon_term', 'trumpet', 'instruments', None),
    ('lexicon_term', 'horn', 'instruments', None),
    ('lexicon_term', 'organ', 'instruments', None),
    ('lexicon_term', 'flauti', 'instruments', None),
    ('lexicon_term', 'mallet', 'instruments', None),
    ('lexicon_term', 'marinba', 'instruments', None),
    ('lexicon_term', 'percussion', 'instruments', None),
    ('lexicon_term', 'kyrie', 'liturgical', None),
    ('lexicon_term', 'gloria', 'liturgical', None),
    ('lexicon_term', 'credo', 'liturgical', None),
    ('lexicon_term', 'sanctus', 'liturgical', None),
    ('lexicon_term', 'benedictus', 'liturgical', None),
    ('lexicon_term', 'agnus dei', 'liturgical', None),
    ('lexicon_term', 'lacrymosa', 'liturgical', None),
    ('lexicon_term', 'dies irae', 'liturgical', None),
    ('lexicon_term', 'hostias', 'liturgical', None),
    ('lexicon_term', 'offertorium', 'liturgical', None),
    ('lexicon_term', 'communio', 'liturgical', None),
    ('lexicon_term', 'ave verum', 'liturgical', None),
    ('lexicon_term', 'ave maria', 'liturgical', None),
    ('lexicon_term', 'corpus', 'liturgical', None),
    ('lexicon_term', 'mater', 'liturgical', None),
    ('lexicon_term', 'recordare', 'liturgical', None),
    ('lexicon_term', 'lacrimosa', 'liturgical', None),
    ('lexicon_term', 'confutatis', 'liturgical', None),
    ('lexicon_term', 'rex', 'liturgical', None),
    ('lexicon_term', 'laudate', 'liturgical', None),
    ('lexicon_term', 'sequentia', 'liturgical', None),
    ('lexicon_term', 'tremendae', 'liturgical', None),
    ('lexicon_term', 'dominum', 'liturgical', None),
    ('lexicon_term', 'allegro', 'movements', None),
    ('lexicon_term', 'allegretto', 'movements', None),
    ('lexicon_term', 'andante', 'movements', None),
    ('lexicon_term', 'andantino', 'movements', None),
    ('lexicon_term', 'largo', 'movements', None),
    ('lexicon_term', 'larghetto', 'movements', None),
    ('lexicon_term', 'adagio', 'movements', None),
    ('lexicon_term', 'presto', 'movements', None),
    ('lexicon_term', 'prestissimo', 'movements', None),
    ('lexicon_term', 'vivace', 'movements', None),
    ('lexicon_term', 'molto vivace', 'movements', None),
    ('lexicon_term', 'moderato', 'movements', None),
    ('lexicon_term', 'grave', 'movements', None),
    ('lexicon_term', 'maestoso', 'movements', None),
    ('lexicon_term', 'rondo', 'movements', None),
    ('lexicon_term', 'rondò', 'movements', None),
    ('lexicon_term', 'scherzo', 'movements', None),
    ('lexicon_term', 'menuetto', 'movements', None),
    ('lexicon_term', 'minuet', 'movements', None),
    ('lexicon_term', 'finale', 'movements', None),
    ('lexicon_term', 'introduction', 'movements', None),
    ('lexicon_term', 'ouverture', 'movements', None),
    ('lexicon_term', 'overture', 'movements', None),
    ('lexicon_term', 'intermezzo', 'movements', None),
    ('lexicon_term', 'aria', 'movements', None),
    ('lexicon_term', 'recitative', 'movements', None),
    ('lexicon_term', 'recitativo', 'movements', None),
    ('lexicon_term', 'cadenza', 'movements', None),
    ('lexicon_term', 'grazioso', 'movements', None),
    ('lexicon_term', 'c', 'notes', None),
    ('lexicon_term', 'd', 'notes', None),
    ('lexicon_term', 'e', 'notes', None),
    ('lexicon_term', 'f', 'notes', None),
    ('lexicon_term', 'g', 'notes', None),
    ('lexicon_term', 'a', 'notes', None),
    ('lexicon_term', 'b', 'notes', None),
    ('lexicon_term', 'do', 'notes', None),
    ('lexicon_term', 're', 'notes', None),
    ('lexicon_term', 'mi', 'notes', None),
    ('lexicon_term', 'fa', 'notes', None),
    ('lexicon_term', 'sol', 'notes', None),
    ('lexicon_term', 'la', 'notes', None),
    ('lexicon_term', 'si', 'notes', None),
    ('lexicon_term', 'flat', 'notes', None),
    ('lexicon_term', 'sharp', 'notes', None),
    ('lexicon_term', 'bemol', 'notes', None),
    ('lexicon_term', 'sostenido', 'notes', None),
    ('lexicon_term', 'major', 'notes', None),
    ('lexicon_term', 'minor', 'notes', None),
    ('lexicon_term', 'satb', 'performing_forces', None),
    ('lexicon_term', 'ssaa', 'performing_forces', None),
    ('lexicon_term', 'ttbb', 'performing_forces', None),
    ('lexicon_term', 'sab', 'performing_forces', None),
    ('lexicon_term', 'soprano', 'performing_forces', None),
    ('lexicon_term', 'alto', 'performing_forces', None),
    ('lexicon_term', 'tenor', 'performing_forces', None),
    ('lexicon_term', 'bass', 'performing_forces', None),
    ('lexicon_term', 'solo', 'performing_forces', None),
    ('lexicon_term', 'duet', 'performing_forces', None),
    ('lexicon_term', 'choir', 'performing_forces', None),
    ('lexicon_term', 'chorus', 'performing_forces', None),
    ('lexicon_term', 'lux aeterna', 'phrases', None),
    ('lexicon_term', 'sancta maria', 'phrases', None),
    ('lexicon_term', 'te deum', 'phrases', None),
    ('lexicon_term', 'eine kleine nachtmusik', 'phrases', None),
    ('lexicon_term', 'lacrimosa dies illa', 'phrases', None),
    ('lexicon_term', 'stabat mater', 'phrases', None),
    ('lexicon_term', 'o magnum mysterium', 'phrases', None),
    ('lexicon_term', 'salve regina', 'phrases', None),
    ('lexicon_term', 'pater noster', 'phrases', None),
    ('lexicon_term', 'kyrie eleison', 'phrases', None),
    ('lexicon_term', 'gloria in excelsis', 'phrases', None),
    ('lexicon_term', 'sanctus dominus', 'phrases', None),
    ('lexicon_term', 'benedictus qui venit', 'phrases', None),
    ('lexicon_term', 'don giovanni', 'phrases', None),
    ('lexicon_term', 'die zauberflöte', 'phrases', None),
    ('lexicon_term', 'così fan tutte', 'phrases', None),
    ('lexicon_term', 'le nozze di figaro', 'phrases', None),
    ('lexicon_term', 'magic flute', 'phrases', None),
    ('lexicon_term', 'marriage of figaro', 'phrases', None),
    ('lexicon_term', 'great mass', 'phrases', None),
    ('lexicon_term', 'mass in c minor', 'phrases', None),
    ('lexicon_term', 'none', 'phrases', None),
)


def _load_db_rows() -> tuple[tuple[str, str, str, str | None], ...] | None:
    if os.environ.get("PYTEST_CURRENT_TEST"):
        return None
    try:
        import pymysql

        host = os.environ.get("OSAP_DB_HOST") or os.environ.get("OSAP_INDEX_DB_HOST")
        port_s = os.environ.get("OSAP_DB_PORT") or "3306"
        user = os.environ.get("OSAP_DB_USER") or os.environ.get("OSAP_INDEX_DB_USER")
        password = os.environ.get("OSAP_DB_PASSWORD") or os.environ.get("OSAP_INDEX_DB_PASSWORD")
        storage_db = os.environ.get("OSAP_STORAGE_DB_NAME") or "osap_storage"
        if not host or not user:
            toml_path = _ROOT / "osap.toml"
            if toml_path.exists():
                db = tomllib.loads(toml_path.read_text(encoding="utf-8")).get("db") or {}
                host = host or str(db.get("host") or "")
                port_s = str(db.get("port") or port_s)
                user = user or str(db.get("user") or "")
                password = password if password is not None else str(db.get("password") or "")
        if not host or not user:
            return None
        conn = pymysql.connect(
            host=host,
            port=int(port_s),
            user=user,
            password=password or "",
            database=storage_db,
            charset="utf8mb4",
            connect_timeout=2,
            read_timeout=3,
        )
        try:
            with conn.cursor() as cur:
                cur.execute(
                    "SELECT rule_group, rule_key, rule_value, extra_json "
                    "FROM canonical_rules WHERE active = 1 ORDER BY id"
                )
                fetched = cur.fetchall()
            if fetched:
                return tuple(
                    (str(r[0]), str(r[1]), str(r[2]), str(r[3]) if r[3] is not None else None)
                    for r in fetched
                )
        finally:
            conn.close()
    except Exception:
        _LOGGER.debug("Usando reglas canónicas embebidas (sin conexión a canonical_rules)", exc_info=True)
    return None


@lru_cache(maxsize=1)
def load_all_rules() -> tuple[tuple[str, str, str, str | None], ...]:
    """Devuelve todas las reglas activas `(rule_group, rule_key, rule_value, extra_json)`."""
    db_rows = _load_db_rows()
    return db_rows if db_rows is not None else _DEFAULT_ROWS


def rules_by_group(group: str) -> list[tuple[str, str, dict[str, Any]]]:
    """Filtra reglas de un grupo concreto devolviendo `(key, value, extra_dict)`."""
    out: list[tuple[str, str, dict[str, Any]]] = []
    for g, k, v, ex in load_all_rules():
        if g != group:
            continue
        extra: dict[str, Any] = {}
        if ex:
            try:
                parsed = json.loads(ex)
                if isinstance(parsed, dict):
                    extra = parsed
            except Exception:
                pass
        out.append((k, v, extra))
    return out


def load_lexicon_meta() -> dict[str, object]:
    """Reconstruye el diccionario de metadatos del léxico (stopwords, proper_names, etc.)."""
    out: dict[str, object] = {}
    for k, v, _ in rules_by_group("lexicon_meta"):
        try:
            out[k] = json.loads(v)
        except Exception:
            out[k] = v
    return out


def load_lexicon_terms() -> dict[str, set[str]]:
    """Devuelve `{category: {term, ...}}` desde `lexicon_term`."""
    out: dict[str, set[str]] = {}
    for term, cat, _ in rules_by_group("lexicon_term"):
        out.setdefault(cat, set()).add(term.lower())
    return out


def load_transliteration_map() -> dict[str, str]:
    """Devuelve la tabla de transliteración cirílico -> latino."""
    return {k: v for k, v, _ in rules_by_group("transliteration")}


def load_genre_map() -> dict[str, str]:
    """Devuelve el mapa de géneros crudos -> género canónico."""
    return {k: v for k, v, _ in rules_by_group("genre_map")}


def load_voice_patterns() -> list[dict[str, object]]:
    """Devuelve los patrones regex de voces `{label, pattern, flags}`."""
    return [
        {"label": k, "pattern": v, "flags": int(ex.get("flags", 0))}
        for k, v, ex in rules_by_group("voice_patterns")
    ]
