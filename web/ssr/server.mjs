// Resumen: servidor SSR de las páginas públicas (compositores y obras). Renderiza la app
// React en servidor, inyecta metadatos y estado inicial, y cachea el HTML. Apache/nginx le
// envían solo las rutas públicas; el resto sigue siendo la SPA estática.
//
// Uso: node ssr/server.mjs
// Variables: OSAP_API_ORIGIN (def. http://127.0.0.1:8001), OSAP_SSR_PORT (3000),
// OSAP_PUBLIC_ORIGIN (def. http://osap-app), OSAP_SSR_DEV=1 (sin caché), OSAP_SSR_TTL (60),
// OSAP_SSR_STALE (600).

import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const DIST = process.env.OSAP_WEB_DIST ?? join(__dirname, "..", "dist");
const SSR_ENTRY = process.env.OSAP_SSR_ENTRY ?? join(__dirname, "..", "dist-ssr", "entry-server.js");
const API = (process.env.OSAP_API_ORIGIN ?? "http://127.0.0.1:8001").replace(/\/+$/, "");
const PORT = Number(process.env.OSAP_SSR_PORT ?? 3000);
const PUBLIC_ORIGIN = (process.env.OSAP_PUBLIC_ORIGIN ?? "http://osap-app").replace(/\/+$/, "");
const DEV = process.env.OSAP_SSR_DEV === "1" || process.env.NODE_ENV !== "production";
const TTL_MS = Number(process.env.OSAP_SSR_TTL ?? 60) * 1000;
const API_TIMEOUT_MS = Number(process.env.OSAP_SSR_API_TIMEOUT ?? 12000);
const STALE_MS = Number(process.env.OSAP_SSR_STALE ?? 600) * 1000;

const { render } = await import(pathToFileURL(SSR_ENTRY).href);
const template = await readFile(join(DIST, "index.html"), "utf8");

const LANGS = new Set(["es", "ca", "fr", "en", "de"]);
const cache = new Map();
const inflight = new Map();

function languageFrom(req, requestUrl) {
  // Prioridad: ?lang explícito > cookie de preferencia > español (idioma del sitio).
  // No se usa Accept-Language: si el navegador está en inglés, Chrome auto-traduce la
  // página y destrozaba las iniciales de los avatares («AD» → «ANUNCIO», «AK» → «Alaska»).
  try {
    const fromQuery = new URL(requestUrl, "http://localhost").searchParams.get("lang");
    if (fromQuery && LANGS.has(fromQuery)) return fromQuery;
  } catch {
    // URL inválida: se ignora
  }
  const cookie = /(?:^|;\s*)osap\.lang=(es|ca|fr|en|de)/.exec(req.headers.cookie ?? "");
  if (cookie) return cookie[1];
  return "es";
}

function darkFrom(req) {
  return /(?:^|;\s*)osap\.theme=dark/.test(req.headers.cookie ?? "");
}

async function apiGet(path) {
  try {
    const res = await fetch(`${API}/api/v1${path}`, {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(API_TIMEOUT_MS),
    });
    if (!res.ok) return { ok: false, status: res.status, data: null };
    const body = await res.json();
    if (body?.success !== true || body.data === undefined) {
      return { ok: false, status: 502, data: null };
    }
    return { ok: true, status: 200, data: body.data };
  } catch {
    return { ok: false, status: 503, data: null };
  }
}

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function safeJson(value) {
  return JSON.stringify(value).replace(/</g, "\\u003c").replace(/\u2028|\u2029/g, "");
}

function years(birth, death) {
  const b = String(birth ?? "").trim();
  const d = String(death ?? "").trim();
  if (b && d) return `${b}–${d}`;
  if (b) return `${b}–`;
  return d ? `–${d}` : "";
}

function truncate(text, max = 300) {
  const clean = String(text ?? "").replace(/\s+/g, " ").trim();
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}

async function prefetch(pathname, searchParams) {
  const health = await apiGet("/system/health");
  const state = {
    system: health.ok ? { health: health.data } : undefined,
    composers: undefined,
    publicWork: undefined,
    representation: undefined,
    classification: undefined,
    meta: null,
    status: 200,
  };

  if (pathname === "/") {
    state.meta = {
      title: "OpenMusicRepository — Partituras musicales de dominio público | OSAP",
      description:
        "OpenMusicRepository (OSAP) — catálogo abierto de partituras musicales de dominio público (IMSLP, PDMX, CPDL, OpenScore, Mutopia). Busca por obra, compositor, época, género o instrumento.",
      canonical: `${PUBLIC_ORIGIN}/`,
      canonicalPath: "/",
      robots: "index, follow",
      jsonLd: {
        "@context": "https://schema.org",
        "@type": "WebSite",
        name: "OpenMusicRepository",
        alternateName: "OSAP",
        url: `${PUBLIC_ORIGIN}/`,
        potentialAction: {
          "@type": "SearchAction",
          target: `${PUBLIC_ORIGIN}/obras?q={search_term_string}`,
          "query-input": "required name=search_term_string",
        },
      },
    };
    return state;
  }

  const classificationPages = {
    "/genres": {
      title: "Géneros musicales — Clasificación | OpenMusicRepository",
      description:
        "Familias y géneros musicales del catálogo de OpenMusicRepository: clásica, sacra, jazz, popular y más; consulta obras, compositores y partituras por género.",
      endpoint: "/genres",
      key: "genres",
    },
    "/catalogues": {
      title: "Catálogos musicales — Clasificación | OpenMusicRepository",
      description:
        "Catálogos temáticos de obras musicales (Köchel, BWV y otros) disponibles en OpenMusicRepository.",
      endpoint: "/catalogues",
      key: "catalogues",
    },
    "/epochs": {
      title: "Épocas históricas — Clasificación | OpenMusicRepository",
      description:
        "Épocas y periodos históricos de la música representados en OpenMusicRepository: medieval, renacimiento, barroco, clasicismo, romanticismo y música contemporánea.",
      endpoint: "/epochs",
      key: "epochs",
    },
    "/ensembles": {
      title: "Formaciones musicales — Clasificación | OpenMusicRepository",
      description:
        "Formaciones y ensembles vocales e instrumentales del catálogo de OpenMusicRepository.",
      endpoint: "/ensembles",
      key: "ensembles",
    },
    "/instruments": {
      title: "Instrumentos y voces — Clasificación | OpenMusicRepository",
      description:
        "Instrumentos, voces y familias instrumentales presentes en el catálogo de OpenMusicRepository.",
      endpoint: "/instruments",
      key: "instruments",
    },
  };
  const classification = classificationPages[pathname];
  if (classification) {
    const result = await apiGet(classification.endpoint);
    if (!result.ok) {
      return { ...state, degraded: result.status >= 500, status: result.status };
    }
    state.classification = { [classification.key]: result.data };
    if (pathname === "/instruments") {
      const categories = await apiGet("/instrument-categories");
      if (categories.ok) state.classification.instrumentCategories = categories.data;
    }
    state.meta = {
      title: classification.title,
      description: classification.description,
      canonical: `${PUBLIC_ORIGIN}${pathname}`,
      robots: "index, follow",
      jsonLd: {
        "@context": "https://schema.org",
        "@type": "CollectionPage",
        name: classification.title,
        description: classification.description,
        url: `${PUBLIC_ORIGIN}${pathname}`,
      },
    };
    return state;
  }

  if (pathname === "/composers") {
    const q = (searchParams.get("q") ?? "").trim();
    const query = new URLSearchParams({ limit: "30", offset: "0", visible: "visible" });
    if (q) query.set("q", q);
    const list = await apiGet(`/composers?${query.toString()}`);
    if (!list.ok) return { ...state, degraded: true };
    state.composers = { list: list.data, q, lastQuery: q, lastOffset: 0 };
    state.meta = {
      title: q
        ? `Compositores: ${q} | OpenMusicRepository`
        : "Compositores — obras y partituras | OpenMusicRepository",
      description:
        "Listado de compositores con sus obras, biografías y partituras disponibles en OpenMusicRepository; busca por nombre o filtra por época, género e instrumento.",
      canonical: `${PUBLIC_ORIGIN}/composers`,
      robots: q ? "noindex, follow" : "index, follow",
    };
    return state;
  }

  if (pathname === "/obras" || pathname === "/obras/") {
    state.meta = {
      title: "Obras — busca por título, compositor, época, género e instrumento | OpenMusicRepository",
      description:
        "Busca obras musicales por título o compositor y combina época, género e instrumento. Consulta representaciones, partituras y datos de composición en OpenMusicRepository.",
      canonical: `${PUBLIC_ORIGIN}/obras`,
      robots: "index, follow",
      jsonLd: {
        "@context": "https://schema.org",
        "@type": "CollectionPage",
        name: "Obras — OpenMusicRepository",
        url: `${PUBLIC_ORIGIN}/obras`,
      },
    };
    return state;
  }

  const person = /^\/composers\/([^/]+)(?:\/[^/]+)?\/?$/.exec(pathname);
  if (person) {
    const id = decodeURIComponent(person[1]);
    const [biography, works, indexWorks] = await Promise.all([
      apiGet(`/composers/${encodeURIComponent(id)}/biography`),
      apiGet(`/composers/${encodeURIComponent(id)}/works?limit=200&offset=0`),
      apiGet(`/composers/${encodeURIComponent(id)}/index-works?limit=300&offset=0`),
    ]);
    if (!biography.ok) return { ...state, degraded: biography.status >= 500, status: biography.status };
    state.composers = {
      biography: biography.data,
      works: works.ok ? works.data : { items: [], total: 0 },
      worksFor: id,
      indexWorks: indexWorks.ok ? indexWorks.data : undefined,
      indexWorksFor: id,
    };
    const name = String(biography.data?.name ?? "Compositor");
    const period = years(biography.data?.birth_year, biography.data?.death_year);
    const worksTotal = Number(works.data?.total ?? 0);
    let personDescription = truncate(biography.data?.biography_summary) || "";
    if (personDescription.length < 120) {
      personDescription = [
        personDescription,
        `Ficha de ${name}${period ? ` (${period})` : ""} en OpenMusicRepository:`,
        `${worksTotal} obra${worksTotal === 1 ? "" : "s"} catalogada${worksTotal === 1 ? "" : "s"}`,
        "biografía, representaciones, partituras y fuentes documentales.",
      ]
        .filter(Boolean)
        .join(" ");
    }
    state.meta = {
      title: `${name}${period ? ` (${period})` : ""} — Obras y partituras | OpenMusicRepository`,
      description: truncate(personDescription),
      canonical: `${PUBLIC_ORIGIN}${pathname}`,
      robots: "index, follow",
      jsonLd: {
        "@context": "https://schema.org",
        "@type": "Person",
        name,
        jobTitle: "Compositor",
        url: `${PUBLIC_ORIGIN}${pathname}`,
        description: truncate(personDescription),
        ...(biography.data?.birth_year ? { birthDate: String(biography.data.birth_year) } : {}),
        ...(biography.data?.death_year ? { deathDate: String(biography.data.death_year) } : {}),
        ...(biography.data?.biography_nationality
          ? { nationality: biography.data.biography_nationality }
          : {}),
        ...(biography.data?.image_url ? { image: biography.data.image_url } : {}),
      },
    };
    return state;
  }

  const representation = /^\/representacion\/([^/]+)\/?$/.exec(pathname);
  if (representation) {
    const id = decodeURIComponent(representation[1]);
    const sheet = await apiGet(`/representations/${encodeURIComponent(id)}`);
    if (!sheet.ok) {
      return {
        ...state,
        representation: { id, sheet: null, status: sheet.status === 404 ? "missing" : "loading" },
        status: sheet.status === 404 ? 404 : 503,
        degraded: sheet.status >= 500,
      };
    }
    state.representation = { id, sheet: sheet.data, status: "ok" };
    const title = String(sheet.data?.title ?? "Representación");
    const composer = sheet.data?.composer ? ` de ${sheet.data.composer}` : "";
    const provider = sheet.data?.provider ? ` · ${sheet.data.provider}` : "";
    const format = sheet.data?.format ? ` · ${sheet.data.format}` : "";
    state.meta = {
      title: `${title}${composer} — Partituras | OpenMusicRepository`,
      description: String(
        sheet.data?.description ||
          `Representación de ${title}${composer}${provider}${format} en OpenMusicRepository.`,
      ).slice(0, 300),
      canonical: `${PUBLIC_ORIGIN}/representacion/${encodeURIComponent(id)}`,
      robots: "index, follow",
      jsonLd: {
        "@context": "https://schema.org",
        "@type": "CreativeWork",
        name: title,
        composer: sheet.data?.composer || undefined,
        url: `${PUBLIC_ORIGIN}/representacion/${encodeURIComponent(id)}`,
        encodingFormat: sheet.data?.format || undefined,
        isPartOf: { "@type": "MusicComposition", name: title },
      },
    };
    return state;
  }

  const work = /^\/obras\/([^/]+)(?:\/[^/]+)?\/?$/.exec(pathname);
  if (work) {
    const raw = decodeURIComponent(work[1]);
    const id = raw.startsWith("index-") ? raw : `index-${raw}`;
    const sheet = await apiGet(`/works/public/${encodeURIComponent(id)}`);
    if (!sheet.ok) {
      return {
        ...state,
        publicWork: { sheet: null, status: sheet.status === 404 ? "missing" : "loading" },
        status: sheet.status === 404 ? 410 : 503,
        degraded: sheet.status >= 500,
      };
    }
    state.publicWork = { sheet: sheet.data, status: "ok" };
    const title = String(sheet.data?.work?.title ?? "Obra");
    const composer = sheet.data?.work?.composer ? ` de ${sheet.data.work.composer}` : "";
    const catalogue = sheet.data?.work?.catalogue ? ` (${sheet.data.work.catalogue})` : "";
    const canonicalWorkId = String(sheet.data?.work?.work_id ?? id);
    const indexId = canonicalWorkId.startsWith("index-")
      ? canonicalWorkId
      : `index-${canonicalWorkId}`;
    const pathParts = pathname.split("/").filter(Boolean);
    const currentSlug = pathParts.length > 2 ? pathParts[2] : "";
    const targetSlug =
      indexId !== id
        ? (title
            .normalize("NFKD")
            .replace(/[\u0300-\u036f]/g, "")
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, "-")
            .replace(/^-+|-+$/g, "")
            .slice(0, 100) || currentSlug)
        : currentSlug;
    const canonicalPath = `/obras/${encodeURIComponent(indexId)}${targetSlug ? `/${encodeURIComponent(targetSlug)}` : ""}`;
    if (indexId !== id) {
      return {
        ...state,
        status: 301,
        redirect: canonicalPath,
      };
    }
    let workDescription =
      `${title}${composer}${catalogue}: representaciones, partituras y datos ` +
      "de composición disponibles en OpenMusicRepository.";
    if (workDescription.length < 120) {
      workDescription +=
        " Consulta la ficha para ver compositor, época, instrumentación y fuentes.";
    }
    const workObj = sheet.data?.work ?? {};
    const repsList = Array.isArray(sheet.data?.representations) ? sheet.data.representations : [];
    const hasMetadata = Boolean(
      workObj.description ||
        workObj.catalogue ||
        workObj.instrumentation ||
        workObj.year ||
        workObj.epoch ||
        workObj.musical_key,
    );
    const isThinWork = repsList.length === 0 || (repsList.length <= 1 && !hasMetadata);
    state.meta = {
      title: `${title}${catalogue}${composer} — Partituras | OpenMusicRepository`,
      description: truncate(workDescription),
      canonical: `${PUBLIC_ORIGIN}${canonicalPath}`,
      canonicalPath,
      robots: isThinWork ? "noindex, follow" : "index, follow",
      jsonLd: {
        "@context": "https://schema.org",
        "@type": "MusicComposition",
        name: title,
        url: `${PUBLIC_ORIGIN}${canonicalPath}`,
        description: truncate(workDescription),
        isAccessibleForFree: true,
        ...(sheet.data?.work?.composer ? { composer: { "@type": "Person", name: sheet.data.work.composer } } : {}),
        ...(sheet.data?.work?.catalogue ? { catalogNumber: sheet.data.work.catalogue } : {}),
        ...(sheet.data?.work?.musical_key ? { musicalKey: sheet.data.work.musical_key } : {}),
        ...(sheet.data?.work?.year != null ? { dateCreated: String(sheet.data.work.year) } : {}),
        ...(sheet.data?.work?.genres ? { genre: sheet.data.work.genres } : {}),
      },
    };
    return state;
  }

  // Landings editoriales y secciones estáticas del sitemap
  const STATIC_SSR_META = {
    "/discover": {
      title: "Descubrir partituras | OpenMusicRepository",
      description: "Descubre obras musicales, compositores y fuentes de partituras en dominio público y licencias libres.",
    },
    "/explore": {
      title: "Explorar el catálogo musical | OpenMusicRepository",
      description: "Explora más de 675.000 obras por compositor, catálogo (BWV, KV, Op.), época, género e instrumento.",
    },
    "/catalog": {
      title: "Catálogo unificado de partituras | OpenMusicRepository",
      description: "Acceso al catálogo unificado de partituras de dominio público en MusicXML, MEI, PDF, LilyPond y MIDI.",
    },
    "/sources": {
      title: "Fuentes y bibliotecas musicales conectadas | OpenMusicRepository",
      description: "Repositorios abiertos integrados en OSAP: IMSLP, CPDL, BNE, OpenScore, Mutopia, PDMX, CRIM, RISM y más.",
    },
    "/support": {
      title: "Apoyar el proyecto | OpenMusicRepository",
      description: "Colabora con el mantenimiento y crecimiento de OpenMusicRepository y su catálogo libre de partituras.",
    },
    "/collaborators": {
      title: "Colaboradores | OpenMusicRepository",
      description: "Personas, corales, instituciones y editores que colaboran con OpenMusicRepository.",
    },
    "/about": {
      title: "Acerca de OSAP | OpenMusicRepository",
      description: "Qué es OSAP y OpenMusicRepository: catálogo abierto de partituras de dominio público para músicos y corales.",
    },
    "/about/how-it-works": {
      title: "Cómo funciona OSAP | OpenMusicRepository",
      description: "Cómo OpenMusicRepository localiza, normaliza, enriquece y enlaza partituras de dominio público.",
    },
    "/amigos": {
      title: "Los amigos — grupos musicales y corales | OpenMusicRepository",
      description: "Comunidad de agrupaciones musicales y corales en OpenMusicRepository: actividades, conciertos y artículos.",
    },
    "/amigos/corales": {
      title: "Corales y agrupaciones participantes | OpenMusicRepository",
      description: "Directorio de corales, orquestas y agrupaciones musicales que participan en OpenMusicRepository.",
    },
    "/amigos/eventos": {
      title: "Conciertos y eventos musicales | OpenMusicRepository",
      description: "Agenda de conciertos, encuentros corales y actividades musicales publicadas por la comunidad de OSAP.",
    },
    "/amigos/articulos": {
      title: "Artículos de la comunidad musical | OpenMusicRepository",
      description: "Artículos, reseñas y experiencias compartidas por corales y músicos de OpenMusicRepository.",
    },
    "/herramientas": {
      title: "Herramientas y formatos de partitura | OpenMusicRepository",
      description: "Software libre y gratuito para abrir, editar, ensayar y convertir partituras MusicXML, MXL, PDF, ABC, LilyPond, MEI, Humdrum y MIDI.",
    },
    "/convertir-pdf": {
      title: "Convertir PDF musical a MusicXML y adaptar partituras | OpenMusicRepository",
      description: "Convierte partituras PDF en MusicXML editable con OCR de letra coral, comparador óptico compás a compás, editor MuseEncore y adaptador automático a SATB, SSA, TTBB, cuarteto de cuerda, orquesta y piano.",
    },
    "/tools": {
      title: "Music Score Tools & Formats | OpenMusicRepository",
      description: "Free and open-source tools to open, edit, rehearse and convert MusicXML, MXL, PDF, ABC, LilyPond, MEI, Humdrum and MIDI scores.",
    },
    "/para-compositores": {
      title: "Compositores, editoriales y tiendas de partituras | OpenMusicRepository",
      description: "Enlaza tu web o tienda como fuente primaria, ofrece escucha y vista previa protegida sin descarga del original y consulta estadísticas reales de alcance.",
    },
    "/for-composers": {
      title: "Composers, Publishers & Sheet Music Stores | OpenMusicRepository",
      description: "Link your official website or store as primary source, offer protected audio previews without score downloads, and track real reach statistics.",
    },
    "/colecciones": {
      title: "Colecciones temáticas de partituras | OpenMusicRepository",
      description: "Selecciones curadas de partituras gratis en dominio público y Creative Commons: coro SATB, Bach en MusicXML, polifonía española, guitarra clásica y música de cámara.",
    },
  };
  const cleanStaticPath = pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
  if (Object.prototype.hasOwnProperty.call(STATIC_SSR_META, cleanStaticPath)) {
    const entry = STATIC_SSR_META[cleanStaticPath];
    state.meta = {
      title: entry.title,
      description: entry.description,
      canonical: `${PUBLIC_ORIGIN}${cleanStaticPath}`,
      canonicalPath: cleanStaticPath,
      robots: "index, follow",
    };
    return state;
  }

  const colMatch = /^\/colecciones\/([^/]+)\/?$/.exec(pathname);
  if (colMatch) {
    const slug = decodeURIComponent(colMatch[1]);
    const res = await apiGet(`/collections/${encodeURIComponent(slug)}?limit=30&offset=0`);
    if (!res.ok || !res.data?.collection) {
      state.status = 404;
      state.meta = {
        title: "Colección no encontrada | OpenMusicRepository",
        description: "No se ha encontrado esta colección temática.",
        canonical: `${PUBLIC_ORIGIN}/colecciones/${encodeURIComponent(slug)}`,
        canonicalPath: `/colecciones/${encodeURIComponent(slug)}`,
        robots: "noindex, follow",
      };
      return state;
    }
    const col = res.data.collection;
    const canonicalPath = `/colecciones/${encodeURIComponent(String(col.slug || slug))}`;
    state.meta = {
      title: `${col.title} | OpenMusicRepository`,
      description: truncate(col.subtitle || col.editorial_text || ""),
      canonical: `${PUBLIC_ORIGIN}${canonicalPath}`,
      canonicalPath,
      robots: "index, follow",
      jsonLd: {
        "@context": "https://schema.org",
        "@type": "CollectionPage",
        name: col.title,
        description: truncate(col.subtitle || col.editorial_text || ""),
        url: `${PUBLIC_ORIGIN}${canonicalPath}`,
      },
    };
    return state;
  }

  return null;
}

function inject(html, state, lang, dark) {
  const meta = state.meta ?? {};
  let out = template;
  out = out.replace(/<html lang="[^"]*"/, `<html lang="${lang}"${dark ? ' data-theme="dark"' : ""}`);
  out = out.replace(/<title>[\s\S]*?<\/title>/, `<title>${escapeHtml(meta.title ?? "OSAP — OpenMusicRepository")}</title>`);
  out = out.replace(
    /<meta name="description" content="[^"]*"\s*\/?>/,
    `<meta name="description" content="${escapeHtml(meta.description ?? "")}" />`,
  );
  const indexable = String(meta.robots ?? "").includes("index");
  const alternatePath = String(meta.canonicalPath ?? "");
  const alternates = indexable && alternatePath
    ? [
        ...[...LANGS].map(
          (code) =>
            `<link rel="alternate" hreflang="${code}" href="${escapeHtml(`${PUBLIC_ORIGIN}${alternatePath}?lang=${code}`)}" />`,
        ),
        `<link rel="alternate" hreflang="x-default" href="${escapeHtml(`${PUBLIC_ORIGIN}${alternatePath}`)}" />`,
      ]
    : [];
  const ogLocaleMap = { es: "es_ES", ca: "ca_ES", fr: "fr_FR", en: "en_US", de: "de_DE" };
  const ogTitle = meta.title ?? "OSAP — OpenMusicRepository";
  const ogDesc = meta.description ?? "OpenMusicRepository — partituras musicales de dominio público con buscador por obra, compositor y catálogo.";
  const ogUrl = meta.canonical ?? `${PUBLIC_ORIGIN}${alternatePath || "/"}`;
  const ogType = alternatePath.startsWith("/composers/")
    ? "profile"
    : alternatePath.startsWith("/obras/")
      ? "music.song"
      : "website";
  const rawImg = state.composers?.detail?.image_url;
  const ogImage = typeof rawImg === "string" && rawImg.startsWith("https://")
    ? rawImg
    : `${PUBLIC_ORIGIN}/partituraEntera.png`;
  const head = [
    meta.canonical ? `<link rel="canonical" href="${escapeHtml(meta.canonical)}" />` : "",
    ...alternates,
    meta.robots ? `<meta name="robots" content="${escapeHtml(meta.robots)}" />` : "",
    `<meta property="og:site_name" content="OpenMusicRepository" />`,
    `<meta property="og:type" content="${ogType}" />`,
    `<meta property="og:locale" content="${ogLocaleMap[lang] ?? "es_ES"}" />`,
    `<meta property="og:title" content="${escapeHtml(ogTitle)}" />`,
    `<meta property="og:description" content="${escapeHtml(ogDesc)}" />`,
    `<meta property="og:url" content="${escapeHtml(ogUrl)}" />`,
    `<meta property="og:image" content="${escapeHtml(ogImage)}" />`,
    `<meta name="twitter:card" content="summary_large_image" />`,
    `<meta name="twitter:title" content="${escapeHtml(ogTitle)}" />`,
    `<meta name="twitter:description" content="${escapeHtml(ogDesc)}" />`,
    `<meta name="twitter:image" content="${escapeHtml(ogImage)}" />`,
    meta.jsonLd ? `<script type="application/ld+json">${safeJson(meta.jsonLd)}</script>` : "",
  ]
    .filter(Boolean)
    .join("\n    ");
  if (head) out = out.replace("</head>", `    ${head}\n  </head>`);
  const initialState = {
    lang,
    dark,
    composers: state.composers,
    system: state.system,
    publicWork: state.publicWork,
    representation: state.representation,
    classification: state.classification,
  };
  const payload = `<script>window.__OSAP_STATE__=${safeJson(initialState)};window.__OSAP_SSR_PATH__=${safeJson(
    meta.canonicalPath ?? "",
  )};</script>`;
  out = out.replace(
    '<div id="root"></div>',
    `<div id="root">${html}</div>${payload}`,
  );
  return out;
}

async function buildPage(url, lang, dark) {
  const parsed = new URL(url, PUBLIC_ORIGIN);
  const state = await prefetch(parsed.pathname, parsed.searchParams);
  if (state === null) return null;
  if (state.degraded) return null;
  if (state.redirect) {
    return {
      status: state.status || 301,
      redirect: state.redirect,
      html: "",
    };
  }
  const explicitLang = parsed.searchParams.get("lang");
  const canonicalPath = String(state.meta?.canonicalPath ?? parsed.pathname);
  const indexable = String(state.meta?.robots ?? "").includes("index");
  // Cada variante ?lang= válida debe ser autocanónica para que Google acepte hreflang.
  const canonical =
    indexable && explicitLang && LANGS.has(explicitLang)
      ? `${PUBLIC_ORIGIN}${canonicalPath}?lang=${explicitLang}`
      : `${PUBLIC_ORIGIN}${canonicalPath}`;
  globalThis.__OSAP_STATE__ = state;
  const html = await render(parsed.pathname + parsed.search, {
    lang,
    dark,
    composers: state.composers,
    system: state.system,
    publicWork: state.publicWork,
    representation: state.representation,
    classification: state.classification,
  });
  return {
    status: state.status,
    html: inject(
      html,
      { ...state, meta: { ...state.meta, canonical, canonicalPath } },
      lang,
      dark,
    ),
  };
}

function cacheKey(req, url) {
  return `${languageFrom(req, url)}|${darkFrom(req) ? "dark" : "light"}|${url}`;
}

function cached(key, build) {
  if (DEV) return build();
  const hit = cache.get(key);
  const now = Date.now();
  if (hit) {
    const age = now - hit.at;
    if (age < TTL_MS) return hit.promise;
    if (age < TTL_MS + STALE_MS) {
      if (!hit.revalidating) {
        hit.revalidating = true;
        void build()
          .then((fresh) => cache.set(key, { at: Date.now(), promise: Promise.resolve(fresh) }))
          .catch(() => {})
          .finally(() => {
            hit.revalidating = false;
          });
      }
      return hit.promise;
    }
  }
  const promise = build().then((result) => {
    cache.set(key, { at: Date.now(), promise: Promise.resolve(result) });
    if (cache.size > 800) {
      const oldest = cache.keys().next().value;
      if (oldest !== undefined) cache.delete(oldest);
    }
    return result;
  });
  cache.set(key, { at: now, promise });
  void promise.catch(() => cache.delete(key));
  return promise;
}

const server = createServer(async (req, res) => {
  const url = req.url ?? "/";
  const pathname = new URL(url, "http://localhost").pathname;
  if (pathname === "/health") {
    res.writeHead(200, { "Content-Type": "text/plain" });
    res.end("ok");
    return;
  }
  const numericWork = /^\/obras\/(\d+)(\/.*)?$/.exec(pathname);
  if (numericWork) {
    const search = new URL(url, "http://localhost").search;
    const resolved = await apiGet(`/seo/resolve/${encodeURIComponent(numericWork[1])}`);
    const targetId = resolved.ok ? resolved.data?.work_id : null;
    const targetSlug = resolved.ok ? resolved.data?.slug : null;
    const location = targetId && targetSlug
      ? `/obras/${targetId}/${targetSlug}${search}`
      : `/obras/index-${numericWork[1]}${numericWork[2] ?? ""}${search}`;
    res.writeHead(301, { Location: location });
    res.end();
    return;
  }
  const isPublic =
    pathname === "/" ||
    pathname === "/composers" ||
    pathname === "/obras" ||
    pathname === "/obras/" ||
    /^\/composers\/[^/]+(?:\/[^/]+)?\/?$/.test(pathname) ||
    /^\/obras\/[^/]+(?:\/[^/]+)?\/?$/.test(pathname) ||
    /^\/representacion\/[^/]+\/?$/.test(pathname) ||
    /^\/(genres|catalogues|epochs|ensembles|instruments)\/?$/.test(pathname) ||
    /^\/(discover|explore|catalog|sources|support|collaborators|about(\/how-it-works)?|amigos(\/(corales|eventos|articulos))?|colecciones(\/[^/]+)?|para-compositores|for-composers|herramientas|tools|convertir-pdf)\/?$/.test(pathname);
  if (!isPublic) {
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("not found");
    return;
  }

  const key = cacheKey(req, pathname + new URL(url, "http://localhost").search);
  const lang = languageFrom(req, url);
  const dark = darkFrom(req);
  try {
    let pending = inflight.get(key);
    if (!pending) {
      pending = cached(key, () => buildPage(url, lang, dark));
      inflight.set(key, pending);
      void pending.finally(() => inflight.delete(key));
    }
    const page = await pending;
    if (page === null) {
      const spa = template;
      res.writeHead(200, {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
      });
      res.end(spa);
      return;
    }
    if (page.redirect) {
      res.writeHead(page.status || 301, {
        Location: page.redirect,
        "Cache-Control": "public, max-age=3600",
      });
      res.end();
      return;
    }
    if (page.degraded || page.status >= 500) {
      // Una ficha pública nunca debe caer al shell SPA: 503 permite reintentar y
      // evita que Google indexe una página vacía.
      cache.delete(key);
      res.writeHead(503, {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
        "Retry-After": "60",
      });
      res.end("<!doctype html><html lang=\"es\"><meta charset=\"utf-8\"><title>Servicio no disponible</title><p>La ficha no está disponible temporalmente. Inténtalo de nuevo.</p></html>");
      return;
    }
    res.writeHead(page.status, {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": page.status === 200
        ? "public, max-age=300, s-maxage=3600, stale-while-revalidate=86400"
        : "no-store",
      Vary: "Accept-Language",
    });
    res.end(page.html);
  } catch (error) {
    console.error("SSR error", error);
    res.writeHead(500, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" });
    res.end("SSR error");
  }
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(`SSR escuchando en http://127.0.0.1:${PORT} (api ${API}, dev=${DEV})`);
});






