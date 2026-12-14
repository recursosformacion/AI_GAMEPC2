// Fase 1 SEO (SPA): metadatos por ruta (title/description/robots) y canonical.
// Las páginas de entidad (/obra, /compositor) las sirve osap-api con HTML real; aquí
// solo se gestionan las rutas de la SPA, marcando como noindex las herramientas internas.

export const SITE_URL = "https://app.openmusicrepository.com";

const DEFAULT_TITLE = "OSAP — OpenMusicRepository";
const DEFAULT_DESCRIPTION =
  "OpenMusicRepository — partituras musicales de dominio público con buscador por obra, compositor y catálogo (KV, BWV, Op.…).";

export interface SeoMeta {
  title: string;
  description: string;
  robots: string;
  canonicalPath: string;
}

const ROUTE_META: Record<string, { title: string; description: string }> = {
  "/": { title: DEFAULT_TITLE, description: DEFAULT_DESCRIPTION },
  "/explore": {
    title: "Explorar el catálogo | OpenMusicRepository",
    description: "Explora obras, compositores y catálogos musicales de dominio público en OpenMusicRepository.",
  },
  "/composers": {
    title: "Compositores — obras y partituras | OpenMusicRepository",
    description:
      "Listado de compositores con sus obras y partituras disponibles en OpenMusicRepository.",
  },
  "/activity": {
    title: "Mi actividad | OpenMusicRepository",
    description: "Estadísticas personales de uso: descargas, cuota y etapa de acceso.",
  },
  "/discover": {
    title: "Descubrir fuentes musicales | OpenMusicRepository",
    description: "Fuentes y catálogos musicales integrados en OpenMusicRepository.",
  },
  "/catalog": {
    title: "Catálogo de obras | OpenMusicRepository",
    description: "Catálogo de obras musicales de dominio público con sus recursos disponibles.",
  },
  "/sources": {
    title: "Fuentes | OpenMusicRepository",
    description: "Proveedores y fuentes de partituras integrados en OpenMusicRepository.",
  },
  "/about": {
    title: "Acerca de OSAP | OpenMusicRepository",
    description: "Qué es OSAP y OpenMusicRepository: catálogo abierto de partituras de dominio público.",
  },
  "/about/how-it-works": {
    title: "Cómo funciona | OpenMusicRepository",
    description: "Cómo OSAP localiza, resuelve y ofrece partituras de dominio público.",
  },
  "/herramientas": {
    title: "Herramientas y formatos de partitura | OpenMusicRepository",
    description:
      "Software libre y gratuito para abrir, editar, ensayar y convertir partituras MusicXML, MXL, PDF, ABC, LilyPond, MEI, Humdrum y MIDI.",
  },
  "/tools": {
    title: "Music Score Tools & Formats | OpenMusicRepository",
    description:
      "Free and open-source tools to open, edit, rehearse and convert MusicXML, MXL, PDF, ABC, LilyPond, MEI, Humdrum and MIDI scores.",
  },
  "/para-compositores": {
    title: "Compositores, editoriales y tiendas de partituras | OpenMusicRepository",
    description:
      "Enlaza tu web o tienda como fuente primaria, ofrece escucha y vista previa protegida sin descarga del original y consulta estadísticas reales de alcance.",
  },
  "/for-composers": {
    title: "Composers, Publishers & Sheet Music Stores | OpenMusicRepository",
    description:
      "Link your official website or store as primary source, offer protected audio previews without score downloads, and track real reach statistics.",
  },
  "/colecciones": {
    title: "Colecciones temáticas de partituras | OpenMusicRepository",
    description:
      "Selecciones curadas de partituras gratis en dominio público y Creative Commons: coro SATB, Bach en MusicXML, polifonía española, guitarra clásica y música de cámara.",
  },
  "/colecciones/partituras-corales-satb": {
    title: "Partituras corales SATB gratis (PDF, MusicXML, MEI) | OpenMusicRepository",
    description:
      "Repertorio coral a cuatro voces mixtas (SATB) en dominio público y licencias libres, con partituras editables y MIDI para ensayar por cuerdas.",
  },
  "/colecciones/bach-musicxml": {
    title: "Obras de J. S. Bach en MusicXML y formatos editables | OpenMusicRepository",
    description:
      "Corales, fugas, preludios, invenciones y cantatas de Johann Sebastian Bach en MusicXML, MEI, LilyPond y MIDI gratis.",
  },
  "/colecciones/polifonia-renacimiento-espanol": {
    title: "Polifonía del Renacimiento español (Victoria, Guerrero, Morales) | OpenMusicRepository",
    description:
      "Motetes, misas y magnificats del Siglo de Oro español en dominio público, procedentes de CPDL, IMSLP, CRIM y la BNE.",
  },
  "/colecciones/guitarra-clasica": {
    title: "Partituras de guitarra clásica gratis en dominio público | OpenMusicRepository",
    description:
      "Estudios, preludios y obras de Sor, Tárrega, Carcassi, Aguado y Giuliani en PDF, MusicXML y LilyPond.",
  },
  "/colecciones/musica-navidad-coro": {
    title: "Villancicos y música coral de Navidad gratis | OpenMusicRepository",
    description:
      "Villancicos tradicionales, motetes de Adviento y corales navideños para coros en dominio público y licencias libres.",
  },
  "/colecciones/cuartetos-y-camara": {
    title: "Cuartetos de cuerda y música de cámara en MusicXML | OpenMusicRepository",
    description:
      "Cuartetos de cuerda, tríos y quintetos de Haydn, Mozart, Beethoven, Schubert y Brahms en formatos editables y PDF.",
  },
  "/support": {
    title: "Apoyar el proyecto | OpenMusicRepository",
    description: "Apoya el mantenimiento y crecimiento de OpenMusicRepository.",
  },
  "/collaborators": {
    title: "Colaboradores | OpenMusicRepository",
    description: "Personas y entidades que colaboran con OpenMusicRepository.",
  },
  "/amigos": {
    title: "Los amigos — grupos musicales | OpenMusicRepository",
    description:
      "Miniblog de agrupaciones musicales: actividades, conciertos y encuentros de los grupos que participan en OSAP.",
  },
  "/amigos/corales": {
    title: "Corales | OpenMusicRepository",
    description: "Corales y agrupaciones musicales participantes en OSAP.",
  },
};

// Herramientas internas o resultados de búsqueda: nunca deben indexarse.
// Se compara por segmento (no por prefijo de cadena) para que /composer y /composers
// no se confundan entre sí.
const NOINDEX_ROUTES = [
  "/studio",
  "/composer",
  "/activity",
  "/admin",
  "/viewer",
  "/resolution",
  "/candidates",
  "/jobs",
  "/knowledge",
  "/providers",
  "/oidc",
  "/corrections",
  "/amigos/editor",
  "/amigos/mis-articulos",
  "/mis",
];

const LANGS = new Set(["es", "ca", "fr", "en", "de"]);

const SORTED_ROUTE_KEYS = Object.keys(ROUTE_META).sort((a, b) => b.length - a.length);

function canonicalPathFor(pathname: string): string {
  if (pathname === "" || pathname === "/") return "/";
  return pathname.replace(/\/+$/, "");
}

function isNoindex(pathname: string, search: string): boolean {
  const matchesSegment = NOINDEX_ROUTES.some(
    (route) => pathname === route || pathname.startsWith(`${route}/`),
  );
  // Cualquier URL con parámetros es un estado de navegación, no contenido canónico:
  // se excluye de indexación (p. ej. /support?mode=register, /corrections?kind=…).
  // Excepción: `?lang=` (variantes hreflang), que sí son indexables.
  const params = new URLSearchParams(search);
  params.delete("lang");
  const hasOtherParams = Array.from(params.keys()).length > 0;
  const isQuery = search.trim() !== "" && hasOtherParams;
  return matchesSegment || isQuery;
}

export function seoMetaForPath(pathname: string, search = ""): SeoMeta {
  const canonicalPath = canonicalPathFor(pathname);
  const key =
    SORTED_ROUTE_KEYS.find((route) => canonicalPath === route) ??
    SORTED_ROUTE_KEYS.find((route) => canonicalPath.startsWith(`${route}/`));
  const base = key ? ROUTE_META[key] : undefined;
  const params = new URLSearchParams(search);
  const lang = params.get("lang");
  params.delete("lang");
  const hasOtherParams = Array.from(params.keys()).length > 0;
  const indexable = !isNoindex(pathname, search);
  return {
    title: base?.title ?? DEFAULT_TITLE,
    description: base?.description ?? DEFAULT_DESCRIPTION,
    robots: indexable ? "index, follow" : "noindex, nofollow",
    canonicalPath:
      indexable && lang && LANGS.has(lang) && !hasOtherParams
        ? `${canonicalPath}?lang=${lang}`
        : canonicalPath,
  };
}
