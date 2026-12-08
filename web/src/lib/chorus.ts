// URL pública de Chorus. En desarrollo se sirve en `http://chorus-app` (Apache →
// /D:/Proyectos/AI_OSAP/Chorus/web); en producción define
// `VITE_CHORUS_URL=https://chorus.openmusicrepository.com`.
export function chorusBaseUrl(): string {
  if (typeof window !== "undefined") {
    const host = window.location.hostname;
    if (host === "osap-app" || host === "localhost" || host === "127.0.0.1") {
      return "http://chorus-app";
    }
  }
  const configured = import.meta.env.VITE_CHORUS_URL?.trim();
  if (configured) return configured.replace(/\/$/, "");
  return import.meta.env.PROD
    ? "https://chorus.openmusicrepository.com"
    : "http://chorus-app";
}

export function chorusHomeUrl(): string {
  return `${chorusBaseUrl()}/`;
}

// Chorus crea su propia sesión OIDC (refresh independiente). No se pasan
// tokens ni parámetros de SSO en la URL: el reconocimiento compartido entre
// subdominios se realiza vía cookie HttpOnly `osap_sso` (24h) en osap-auth.
export function chorusSessionUrl(): string {
  return `${chorusBaseUrl()}/`;
}



