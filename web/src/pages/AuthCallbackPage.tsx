import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { AUTH_RETURN_PATH_KEY, useOidcLogin } from "../components/useOidcLogin";
import { useI18n } from "../i18n/I18n";
import type { Language } from "../i18n/translations";
import { useAuth } from "../state/auth";

const CALLBACK_COPY: Record<
  Language,
  { expiredTitle: string; expiredBody: string; errorTitle: string; retry: string; retrying: string; home: string }
> = {
  es: {
    expiredTitle: "La pantalla de inicio de sesión ha caducado",
    expiredBody:
      "Por seguridad, el acceso caduca si la ventana queda abierta demasiado tiempo sin completarse. Pulsa el botón para entrar de nuevo.",
    errorTitle: "No se pudo completar el inicio de sesión",
    retry: "Volver a iniciar sesión",
    retrying: "Redirigiendo…",
    home: "Volver al inicio",
  },
  ca: {
    expiredTitle: "La pantalla d'inici de sessió ha caducat",
    expiredBody:
      "Per seguretat, l'accés caduca si la finestra queda oberta massa temps sense completar-se. Prem el botó per tornar a entrar.",
    errorTitle: "No s'ha pogut completar l'inici de sessió",
    retry: "Tornar a iniciar sessió",
    retrying: "Redirigint…",
    home: "Tornar a l'inici",
  },
  en: {
    expiredTitle: "The sign-in window has expired",
    expiredBody:
      "For security, sign-in expires if the page stays open too long before completing. Click below to sign in again.",
    errorTitle: "Could not complete sign-in",
    retry: "Sign in again",
    retrying: "Redirecting…",
    home: "Back to home",
  },
  fr: {
    expiredTitle: "La fenêtre de connexion a expiré",
    expiredBody:
      "Par sécurité, la connexion expire si la page reste ouverte trop longtemps. Cliquez ci-dessous pour vous reconnecter.",
    errorTitle: "Impossible de finaliser la connexion",
    retry: "Se reconnecter",
    retrying: "Redirection…",
    home: "Retour à l'accueil",
  },
  de: {
    expiredTitle: "Das Anmeldefenster ist abgelaufen",
    expiredBody:
      "Aus Sicherheitsgründen läuft die Anmeldung ab, wenn die Seite zu lange geöffnet bleibt. Klicken Sie unten, um sich erneut anzumelden.",
    errorTitle: "Anmeldung konnte nicht abgeschlossen werden",
    retry: "Erneut anmelden",
    retrying: "Weiterleitung…",
    home: "Zur Startseite",
  },
};

// Recibe el resultado del callback OIDC:
// - éxito: spa_origin/oidc/callback#access_token=...&refresh_token=...
// - error:  spa_origin/oidc/callback?error=...
// Si se abrió en popup (compatibilidad), envía el resultado al opener; si no,
// completa el login directamente en esta pestaña y vuelve a la página de origen.
export function AuthCallbackPage() {
  const { t, lang } = useI18n();
  const navigate = useNavigate();
  const oidc = useOidcLogin();
  const [error, setError] = useState<string | null>(null);
  const [isExpiredState, setIsExpiredState] = useState(false);

  useEffect(() => {
    const query = new URLSearchParams(window.location.search);
    const err = query.get("error");
    const hash = window.location.hash.replace(/^#/, "");
    const params = new URLSearchParams(hash);
    const access = params.get("access_token");
    const refresh = params.get("refresh_token");

    const send = (data: { type: string; message?: string; access_token?: string; refresh_token?: string }) => {
      if (window.opener) {
        window.opener.postMessage(data, window.location.origin);
        window.close();
        return true;
      }
      return false;
    };

    if (err) {
      // Limpiar el ?error=... feo de la barra de direcciones inmediatamente
      try {
        window.history.replaceState(null, "", window.location.pathname);
      } catch {
        // noop
      }
      if (send({ type: "osap-oidc-error", message: err })) return;
      setIsExpiredState(/state|expir|caduc/i.test(err));
      setError(err);
      return;
    }
    if (access && refresh) {
      if (send({ type: "osap-oidc", access_token: access, refresh_token: refresh })) return;
      useAuth.getState().completeOidc(access, refresh);
      let dest = "/";
      try {
        const saved = sessionStorage.getItem(AUTH_RETURN_PATH_KEY);
        sessionStorage.removeItem(AUTH_RETURN_PATH_KEY);
        if (saved && saved.startsWith("/") && !saved.startsWith("//") && !saved.startsWith("/auth/") && !saved.startsWith("/oidc/")) {
          dest = saved;
        }
      } catch {
        // noop
      }
      window.history.replaceState(null, "", dest);
      navigate(dest, { replace: true });
      return;
    }

    if (send({ type: "osap-oidc-error", message: t("auth.callbackInvalid") })) return;
    setError(t("auth.callbackInvalid"));
  }, [navigate, t]);

  if (error !== null) {
    const copy = CALLBACK_COPY[lang] ?? CALLBACK_COPY.es;
    return (
      <div className="mx-auto my-12 max-w-md rounded-xl border border-osap-border bg-osap-surface p-6 text-center shadow-sm">
        <h1 className="font-display text-lg font-semibold text-osap-ink">
          {isExpiredState ? copy.expiredTitle : copy.errorTitle}
        </h1>
        <p className="mt-2 text-sm text-osap-muted">
          {isExpiredState ? copy.expiredBody : error}
        </p>
        {oidc.error ? <p className="mt-2 text-xs text-red-600">{oidc.error}</p> : null}
        <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
          <button
            type="button"
            disabled={oidc.busy}
            onClick={() => void oidc.start()}
            className="rounded-lg bg-osap-accent px-4 py-2 text-sm font-semibold text-white hover:opacity-95 disabled:opacity-60"
          >
            {oidc.busy ? copy.retrying : copy.retry}
          </button>
          <Link
            to="/"
            className="rounded-lg border border-osap-border px-4 py-2 text-sm font-medium text-osap-ink hover:border-osap-accent"
          >
            {copy.home}
          </Link>
        </div>
      </div>
    );
  }
  return <p className="py-16 text-center text-sm text-osap-muted">{t("auth.completing")}</p>;
}
