// Identidad en la UI (login real con osap-auth).
//
// - access token: memoria (Zustand). No se persiste.
// - refresh token: localStorage (persiste tras recarga), con rotación.
// - Login/logout/refresh conforme a `_docs/account-login-v1-contract.md`.
//
// La autorización real la aplica osap-api. La UI solo usa `roles`/`email_verified` para
// presentación; nunca como decisión de seguridad. No se inventa `tier`.

import { create } from "zustand";
import { authClient, type UserProfile } from "../api/AuthClient";
import { apiClient } from "../api/ApiClient";
import { ApiError } from "../api/errors";
import type { FrontendUser } from "../api/types";

const REFRESH_KEY = "osap.refresh_token";
const LAST_ACTIVITY_KEY = "osap.last_activity";
const SSO_CHECK_KEY = "osap.sso.checked_at";
const AUTH_CHANNEL_NAME = "osap.auth.sync";
export const SESSION_IDLE_TIMEOUT_MS = 4 * 60 * 60 * 1000;

type AuthSyncMessage =
  | { type: "session"; accessToken: string; refreshToken: string }
  | { type: "logout" };

let authChannel: BroadcastChannel | null = null;
function getAuthChannel(): BroadcastChannel | null {
  if (typeof window === "undefined" || typeof BroadcastChannel === "undefined") return null;
  if (!authChannel) {
    authChannel = new BroadcastChannel(AUTH_CHANNEL_NAME);
  }
  return authChannel;
}

function broadcastSession(accessToken: string, refreshToken: string): void {
  try {
    getAuthChannel()?.postMessage({
      type: "session",
      accessToken,
      refreshToken,
    } satisfies AuthSyncMessage);
  } catch {
    // noop
  }
}

function broadcastLogout(): void {
  try {
    getAuthChannel()?.postMessage({ type: "logout" } satisfies AuthSyncMessage);
  } catch {
    // noop
  }
}

async function withRefreshLock<T>(fn: () => Promise<T>): Promise<T> {
  if (typeof navigator !== "undefined" && navigator.locks && typeof navigator.locks.request === "function") {
    return navigator.locks.request("osap.auth.refresh", fn);
  }
  return fn();
}

function ssoAuthOrigin(): string | null {
  if (typeof window === "undefined") return null;
  const host = window.location.hostname.toLowerCase();
  if (host === "openmusicrepository.com" || host.endsWith(".openmusicrepository.com")) {
    return "https://auth.openmusicrepository.com";
  }
  return null;
}

function storageAdminOrigin(): string | null {
  if (typeof window === "undefined") return null;
  const host = window.location.hostname.toLowerCase();
  if (host === "openmusicrepository.com" || host.endsWith(".openmusicrepository.com")) {
    return "https://storage.openmusicrepository.com";
  }
  return null;
}

export function getSessionIdleRemainingMs(): number | null {
  if (!localStorage.getItem(REFRESH_KEY)) return null;
  const lastActivity = Number(localStorage.getItem(LAST_ACTIVITY_KEY));
  if (!Number.isFinite(lastActivity) || lastActivity <= 0) return 0;
  return SESSION_IDLE_TIMEOUT_MS - (Date.now() - lastActivity);
}

export function recordSessionActivity(): void {
  if (useAuth.getState().isAuthenticated()) {
    localStorage.setItem(LAST_ACTIVITY_KEY, String(Date.now()));
  }
}

export function expireSessionIfIdle(): boolean {
  const remaining = getSessionIdleRemainingMs();
  if (remaining !== null && remaining <= 0) {
    useAuth.getState().logout();
    return true;
  }
  return false;
}

type AuthStatus = "anonymous" | "authenticated" | "refreshing";

interface AuthState {
  accessToken: string | null;
  refreshToken: string | null;
  user: FrontendUser | null;
  status: AuthStatus;
  login: (email: string, password: string) => Promise<void>;
  completeOidc: (accessToken: string, refreshToken: string) => void;
  devLogin: () => Promise<boolean>;
  logout: () => void;
  refreshSession: () => Promise<boolean>;
  refreshProfile: () => Promise<void>;
  updateName: (name: string) => Promise<void>;
  rehydrate: () => Promise<void>;
  isAuthenticated: () => boolean;
  isAdmin: () => boolean; // solo presentación
}

function decodeUser(accessToken: string): FrontendUser {
  try {
    const payload = accessToken.split(".")[1] ?? "";
    const padded = payload + "=".repeat((4 - (payload.length % 4)) % 4);
    const raw = JSON.parse(atob(padded.replace(/-/g, "+").replace(/_/g, "/"))) as {
      sub?: string;
      roles?: string[];
      email_verified?: boolean;
    };
    return {
      user_id: raw.sub ?? "unknown",
      roles: Array.isArray(raw.roles) ? raw.roles : ["user"],
      email_verified: raw.email_verified === true,
    };
  } catch {
    return { user_id: "unknown", roles: ["user"], email_verified: false };
  }
}

let refreshInFlight: Promise<boolean> | null = null;

// Refresh proactivo: renueva el access token ~60 s antes de caducar, para que la sesión
// no expire mientras se trabaja (independientemente de si hay llamadas o no).
let refreshTimer: ReturnType<typeof setTimeout> | null = null;

function tokenExpiryMs(token: string): number | null {
  try {
    const payload = token.split(".")[1] ?? "";
    const padded = payload + "=".repeat((4 - (payload.length % 4)) % 4);
    const raw = JSON.parse(atob(padded.replace(/-/g, "+").replace(/_/g, "/"))) as { exp?: number };
    return typeof raw.exp === "number" ? raw.exp * 1000 : null;
  } catch {
    return null;
  }
}

function armRefresh(): void {
  if (refreshTimer !== null) {
    clearTimeout(refreshTimer);
    refreshTimer = null;
  }
  const token = useAuth.getState().accessToken;
  if (token === null) return;
  const exp = tokenExpiryMs(token);
  if (exp === null) return;
  const delay = Math.max(30_000, exp - Date.now() - 60_000);
  refreshTimer = setTimeout(() => {
    void useAuth.getState().refreshSession();
  }, delay);
}

function clearRefresh(): void {
  if (refreshTimer !== null) {
    clearTimeout(refreshTimer);
    refreshTimer = null;
  }
}

// El JWT no lleva nombre/email (privacidad); el perfil se pide a /auth/me y se fusiona.
async function loadProfile(): Promise<Partial<FrontendUser>> {
  try {
    // El perfil se consulta a través de osap-api (mismo origen de la SPA).
    // Así funciona también en desarrollo sin depender de un proxy /auth del servidor web.
    const profile = await apiClient.get<UserProfile>("/auth/me");
    return {
      name: profile.name ?? undefined,
      email: profile.email ?? undefined,
      nickname: profile.nickname ?? undefined,
      phone: profile.phone ?? undefined,
      memberships: profile.memberships ?? undefined,
      roles: Array.isArray(profile.roles) && profile.roles.length > 0 ? profile.roles : undefined,
    };
  } catch {
    return {};
  }
}

export const useAuth = create<AuthState>((set, get) => ({
  accessToken: null,
  refreshToken: null,
  user: null,
  status: "anonymous",

  login: async (email, password) => {
    set({ status: "refreshing" });
    try {
      const session = await authClient.login(email, password);
      localStorage.setItem(REFRESH_KEY, session.refresh_token);
      localStorage.setItem(LAST_ACTIVITY_KEY, String(Date.now()));
      const decoded = decodeUser(session.access_token);
      // Publicar primero el token para que ApiClient pueda autenticar /api/v1/auth/me.
      set({
        accessToken: session.access_token,
        refreshToken: session.refresh_token,
        user: decoded,
        status: "refreshing",
      });
      const profile = await loadProfile();
      set({
        user: { ...decoded, ...profile },
        status: "authenticated",
      });
      armRefresh();
    } catch (error) {
      set({ status: "anonymous" });
      throw error;
    }
  },

  logout: () => {
    const wasAdmin = (get().user?.roles ?? []).includes("admin");
    clearRefresh();
    localStorage.removeItem(REFRESH_KEY);
    localStorage.removeItem(LAST_ACTIVITY_KEY);
    set({ accessToken: null, refreshToken: null, user: null, status: "anonymous" });
    broadcastLogout();
    const origin = ssoAuthOrigin();
    if (origin) {
      void fetch(`${origin}/auth/sso/logout`, {
        method: "POST",
        credentials: "include",
      }).catch(() => {});
    }
    const storageOrigin = wasAdmin ? storageAdminOrigin() : null;
    if (storageOrigin) {
      void fetch(`${storageOrigin}/admin/logout`, {
        method: "POST",
        credentials: "include",
      }).catch(() => {});
    }
  },

  // Sesión admin de desarrollo (solo con OSAP_DEV_AUTH_BYPASS activo en osap-api).
  devLogin: async () => {
    try {
      const session = await apiClient.devSession();
      localStorage.setItem(REFRESH_KEY, session.refresh_token);
      localStorage.setItem(LAST_ACTIVITY_KEY, String(Date.now()));
      set({
        accessToken: session.access_token,
        refreshToken: session.refresh_token,
        user: decodeUser(session.access_token),
        status: "authenticated",
      });
      armRefresh();
      return true;
    } catch {
      return false;
    }
  },

  // Sesión obtenida tras el callback OIDC (osap-api devolvió access+refresh a la SPA).
  completeOidc: (accessToken, refreshToken) => {
    localStorage.setItem(REFRESH_KEY, refreshToken);
    localStorage.setItem(LAST_ACTIVITY_KEY, String(Date.now()));
    const decoded = decodeUser(accessToken);
    set({
      accessToken,
      refreshToken,
      user: decoded,
      status: "authenticated",
    });
    armRefresh();
    // La sesión sintética dev-admin no existe en osap-auth: no pedir /auth/me
    // ni intentar refrescarla contra el proveedor real de identidad.
    if (decoded.user_id !== "dev-admin") {
      void get().refreshProfile();
    }
  },

  refreshProfile: async () => {
    const token = get().accessToken;
    if (!token) return;
    const profile = await loadProfile();
    const current = get().user;
    if (current && Object.keys(profile).length > 0) {
      set({ user: { ...current, ...profile } });
    }
  },

  updateName: async (name: string) => {
    const token = get().accessToken;
    if (!token) return;
    const profile = await authClient.updateMe(token, name);
    const current = get().user;
    if (current) {
      set({ user: { ...current, name: profile.name ?? name } });
    }
  },

  refreshSession: async () => {
    // No permitir que una renovación automática prolongue una sesión inactiva.
    if (expireSessionIfIdle()) return false;
    // Single-flight: si ya hay un refresh en curso, se reutiliza (evita que la
    // rotación del refresh token genere 401 en llamadas concurrentes y cierre sesión).
    if (refreshInFlight) {
      return refreshInFlight;
    }
    refreshInFlight = withRefreshLock(async () => {
      // Si otra pestaña acaba de renovar el access_token mientras esperábamos el lock
      // y aún le quedan >90 s de vida, reutilizarlo sin volver a rotar en osap-auth.
      const curAccess = get().accessToken;
      if (curAccess) {
        const exp = tokenExpiryMs(curAccess);
        if (exp !== null && exp - Date.now() > 90_000) {
          armRefresh();
          return true;
        }
      }
      // Leer siempre el refresh_token más reciente de localStorage por si otra pestaña
      // lo rotó recientemente (evita falsos 401 multi-pestaña).
      const refreshToken = localStorage.getItem(REFRESH_KEY) || get().refreshToken;
      if (!refreshToken) {
        clearRefresh();
        set({ accessToken: null, refreshToken: null, user: null, status: "anonymous" });
        return false;
      }
      // Solo marcar "refreshing" si todavía no estamos autenticados (carga inicial),
      // evitando que la UI parpadee a visitante durante renovaciones en segundo plano.
      const wasAuthenticated = get().accessToken !== null && get().user !== null;
      if (!wasAuthenticated) {
        set({ status: "refreshing" });
      }
      try {
        const session = await authClient.refresh(refreshToken);
        // Si la sesión venció mientras la petición estaba en curso, no la resucitamos.
        if (expireSessionIfIdle()) return false;
        // Rotación: se guarda SIEMPRE el nuevo refresh (el anterior queda consumido)
        // y se difunde a todas las pestañas abiertas para evitar colisiones de rotación.
        localStorage.setItem(REFRESH_KEY, session.refresh_token);
        set({
          accessToken: session.access_token,
          refreshToken: session.refresh_token,
          user: decodeUser(session.access_token),
          status: "authenticated",
        });
        broadcastSession(session.access_token, session.refresh_token);
        armRefresh();
        void get().refreshProfile();
        return true;
      } catch (err) {
        // Si otra pestaña rotó el token mientras tanto, reintentar una vez con el nuevo.
        const latest = localStorage.getItem(REFRESH_KEY);
        if (latest && latest !== refreshToken) {
          try {
            const retrySession = await authClient.refresh(latest);
            localStorage.setItem(REFRESH_KEY, retrySession.refresh_token);
            set({
              accessToken: retrySession.access_token,
              refreshToken: retrySession.refresh_token,
              user: decodeUser(retrySession.access_token),
              status: "authenticated",
            });
            broadcastSession(retrySession.access_token, retrySession.refresh_token);
            armRefresh();
            void get().refreshProfile();
            return true;
          } catch {
            // continuar al manejo estándar
          }
        }
        // Un error transitorio de red o 5xx (p. ej. reinicio de servicio) NO debe cerrar
        // sesión ni disparar /auth/sso/logout global.
        const isAuthRejection =
          err instanceof ApiError && (err.code === "UNAUTHORIZED" || err.code === "FORBIDDEN");
        if (!isAuthRejection && wasAuthenticated) {
          refreshTimer = setTimeout(() => {
            void useAuth.getState().refreshSession();
          }, 30_000);
          return false;
        }
        // Token realmente rechazado (401): limpiar solo esta sesión local sin destruir
        // la cookie SSO global de otros servicios (el SSO logout solo ocurre al pulsar Salir).
        clearRefresh();
        localStorage.removeItem(REFRESH_KEY);
        localStorage.removeItem(LAST_ACTIVITY_KEY);
        set({ accessToken: null, refreshToken: null, user: null, status: "anonymous" });
        return false;
      }
    });
    try {
      return await refreshInFlight;
    } finally {
      refreshInFlight = null;
    }
  },

  rehydrate: async () => {
    const refreshToken = localStorage.getItem(REFRESH_KEY);
    if (!refreshToken) {
      set({ status: "anonymous" });
      // Comprobar cookie HttpOnly compartida `osap_sso` (24h) en osap-auth
      const origin = ssoAuthOrigin();
      if (origin && !window.location.pathname.startsWith("/auth/")) {
        const lastCheck = Number(sessionStorage.getItem(SSO_CHECK_KEY) || "0");
        if (Date.now() - lastCheck > 15_000) {
          try {
            const res = await fetch(`${origin}/auth/session`, {
              credentials: "include",
            });
            if (res.ok) {
              const data = (await res.json()) as { authenticated?: boolean };
              if (data.authenticated === true) {
                sessionStorage.setItem(SSO_CHECK_KEY, String(Date.now()));
                const oidc = await apiClient.get<{ authorize_url: string; configured: boolean }>(
                  "/auth/oidc/start",
                );
                if (oidc.configured && oidc.authorize_url) {
                  sessionStorage.setItem(
                    "osap.auth.return_path",
                    `${window.location.pathname}${window.location.search}`,
                  );
                  window.location.assign(oidc.authorize_url);
                }
              }
            }
          } catch {
            // Sin sesión SSO compartida: permanecer como visitante.
          }
        }
      }
      return;
    }
    const remaining = getSessionIdleRemainingMs();
    if (remaining === 0) {
      get().logout();
      return;
    }
    set({ refreshToken });
    await get().refreshSession();
  },

  isAuthenticated: () => get().user !== null && get().accessToken !== null,
  isAdmin: () => (get().user?.roles ?? []).includes("admin"),
}));

// Sincronizar sesión (access_token + refresh_token) entre pestañas del mismo origen
// para evitar que dos pestañas roten el mismo refresh_token y disparen TokenReuseDetectedError.
if (typeof window !== "undefined") {
  const ch = getAuthChannel();
  if (ch) {
    ch.addEventListener("message", (ev: MessageEvent<AuthSyncMessage>) => {
      const msg = ev.data;
      if (!msg || typeof msg !== "object") return;
      if (msg.type === "session" && msg.accessToken && msg.refreshToken) {
        const prevUser = useAuth.getState().user;
        const decoded = decodeUser(msg.accessToken);
        useAuth.setState({
          accessToken: msg.accessToken,
          refreshToken: msg.refreshToken,
          user: prevUser ? { ...prevUser, ...decoded } : decoded,
          status: "authenticated",
        });
        armRefresh();
      } else if (msg.type === "logout") {
        clearRefresh();
        useAuth.setState({ accessToken: null, refreshToken: null, user: null, status: "anonymous" });
      }
    });
  }
  window.addEventListener("storage", (ev) => {
    if (ev.key !== REFRESH_KEY) return;
    if (ev.newValue) {
      useAuth.setState({ refreshToken: ev.newValue });
    } else if (useAuth.getState().user !== null) {
      clearRefresh();
      useAuth.setState({ accessToken: null, refreshToken: null, user: null, status: "anonymous" });
    }
  });
}

// ApiClient usa esta sesión para adjuntar el Bearer y para el refresh/retry ante 401.
// Ante un 401 tras reintento solo limpia la sesión local (nunca dispara /auth/sso/logout global).
apiClient.setAuthHandler({
  getToken: () => useAuth.getState().accessToken,
  refresh: () => useAuth.getState().refreshSession(),
  logout: () => {
    clearRefresh();
    localStorage.removeItem(REFRESH_KEY);
    localStorage.removeItem(LAST_ACTIVITY_KEY);
    useAuth.setState({ accessToken: null, refreshToken: null, user: null, status: "anonymous" });
  },
});
