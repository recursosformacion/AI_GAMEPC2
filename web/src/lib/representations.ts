export interface RepresentationLike {
  id?: string | null;
  provider: string;
  format: string;
  url?: string | null;
  downloadable?: boolean;
  available?: boolean;
}

const STORAGE_HOSTS = ["storage.openmusicrepository.com", "127.0.0.1", "localhost", "osap-storage"];
const VIEW_FORMATS = new Set(["musicxml", "mxl", "xml", "mei", "pdf"]);
const PROXY_VIEW_FORMATS = new Set(["musicxml", "mxl", "xml", "mei", "midi", "mid"]);
// Proveedores externos con reto anti-bot (Cloudflare) donde el proxy del servidor
// recibiría 403 challenge y el fichero solo puede descargarse en el navegador.
const NO_PROXY_PROVIDERS = new Set(["cpdl", "imslp"]);
const DIRECT_FILE_EXT_RE =
  /\.(mxl|xml|musicxml|mei|mid|midi|pdf|sib|mus|musx|mscz|mscx|ly|abc|zip|kar|nwc|enc|cap|capx)(\?.*)?$/i;

export function isStorageUrl(url?: string | null): boolean {
  if (!url) return false;
  if (url.startsWith("/api/download/") || url.startsWith("/api/v1/representations/")) return true;
  try {
    const base = typeof window !== "undefined" ? window.location.origin : "http://localhost";
    return STORAGE_HOSTS.includes(new URL(url, base).hostname);
  } catch {
    return false;
  }
}

export function representationViewHref(
  id?: string | null,
  format?: string | null,
  workTitle?: string | null,
): string | null {
  if (!id) return null;
  const fmt = (format ?? "").toLowerCase();
  const title = workTitle ? `&title=${encodeURIComponent(workTitle)}` : "";
  if (fmt === "midi" || fmt === "mid") {
    return `/viewer?rep=${encodeURIComponent(id)}&format=midi${title}`;
  }
  if (VIEW_FORMATS.has(fmt)) {
    return `/viewer?rep=${encodeURIComponent(id)}${title}`;
  }
  return `/api/v1/representations/${encodeURIComponent(id)}/download?view=1`;
}

export interface RepresentationActionState {
  isOmr: boolean;
  externalHref: string | null;
  externalIsDirectFile: boolean;
  webHref: string | null;
  viewHref: string | null;
  downloadHref: string | null;
  canView: boolean;
  canDownload: boolean;
}

export function getRepresentationActions(
  representation: RepresentationLike,
  workTitle?: string | null,
): RepresentationActionState {
  const id = representation.id?.trim() ?? "";
  const provider = representation.provider ?? "";
  const providerKey = provider.toLowerCase();
  const isOmr = providerKey === "omr";
  // OMR es interno: no debe ofrecer "Abrir en OMR". El botón externo es solo para
  // proveedores de terceros con una página/URL propia.
  const externalHref =
    !isOmr && representation.url && !isStorageUrl(representation.url) ? representation.url : null;
  const externalIsDirectFile = Boolean(externalHref && DIRECT_FILE_EXT_RE.test(externalHref));
  const localAccess =
    representation.downloadable === true || (externalHref === null && representation.available !== false);
  const canOpen = Boolean(id) && (isOmr || localAccess);
  const fmt = (representation.format ?? "").toLowerCase();
  const canProxyView =
    Boolean(id && externalHref) &&
    representation.available !== false &&
    PROXY_VIEW_FORMATS.has(fmt) &&
    !NO_PROXY_PROVIDERS.has(providerKey);
  const canView = canOpen || canProxyView;
  return {
    isOmr,
    externalHref,
    externalIsDirectFile,
    webHref: isOmr ? null : (representation.url ?? null),
    viewHref: canView ? representationViewHref(id, representation.format, workTitle) : null,
    downloadHref: canOpen
      ? `/api/v1/representations/${encodeURIComponent(id)}/download`
      : null,
    canView,
    canDownload: canOpen,
  };
}


