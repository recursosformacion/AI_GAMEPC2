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
// tokens de OSAP en la URL: compartir el refresh provoca que la rotación de
// cualquiera de los dos clientes invalide la sesión del otro.
// Cuando el usuario ya está autenticado en OSAP App, `?sso=1` indica a Chorus
// que dispare inmediatamente el flujo OIDC silencioso sin mostrar pantalla de login.
export function chorusSessionUrl(authenticated = false): string {
  return authenticated ? `${chorusBaseUrl()}/?sso=1` : `${chorusBaseUrl()}/`;
}



