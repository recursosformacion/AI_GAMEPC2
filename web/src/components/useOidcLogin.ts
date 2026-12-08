import { useState } from "react";
import { apiClient } from "../api/ApiClient";
import { useI18n } from "../i18n/I18n";

interface OidcStart {
  authorize_url: string;
  configured: boolean;
}

export const AUTH_RETURN_PATH_KEY = "osap.auth.return_path";

// Inicia el login OIDC en la misma pestaña (sin popups bloqueados ni ventanas intermedias).
// Siempre añade `prompt=login` para que un inicio de sesión explícito pida credenciales
// en lugar de reutilizar una sesión olvidada en osap-auth.
export function useOidcLogin(_onDone?: () => void) {
  const { t } = useI18n();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const start = async (): Promise<boolean> => {
    setBusy(true);
    setError(null);
    try {
      const result = await apiClient.get<OidcStart>("/auth/oidc/start");
      if (!result.configured || !result.authorize_url) {
        setBusy(false);
        return false;
      }
      try {
        const current = `${window.location.pathname}${window.location.search}`;
        if (current && !current.startsWith("/auth/")) {
          sessionStorage.setItem(AUTH_RETURN_PATH_KEY, current);
        }
      } catch {
        // sessionStorage puede no estar disponible en modos privados estrictos
      }
      const target = new URL(result.authorize_url, window.location.origin);
      target.searchParams.set("prompt", "login");
      window.location.assign(target.toString());
      return true;
    } catch {
      setBusy(false);
      setError(t("auth.oidcUnavailable"));
      return false;
    }
  };

  return { start, error, busy };
}
