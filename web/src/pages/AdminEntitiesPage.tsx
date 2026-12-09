// Administración de Entidades — vista embebida de Chorus (fuente única de verdad).
//
// Chorus es el único propietario de las tablas de entidades/grupos (`groups`,
// `group_sections`, `group_roles`, `group_members`). Esta pantalla incrusta la
// vista `?embed=admin-entities` de Chorus dentro del marco de AdminLayout para
// no cambiar de entorno ni duplicar tablas ni formularios.

import { useEffect, useMemo, useRef } from "react";
import { chorusBaseUrl } from "../lib/chorus";
import { useAuth } from "../state/auth";

export function AdminEntitiesPage() {
  const accessToken = useAuth((s) => s.accessToken);
  const iframeRef = useRef<HTMLIFrameElement>(null);

  const chorusOrigin = useMemo(() => chorusBaseUrl(), []);
  const embedUrl = `${chorusOrigin}/?embed=admin-entities`;

  const pushToken = () => {
    const win = iframeRef.current?.contentWindow;
    if (!win || !accessToken) return;
    try {
      win.postMessage({ type: "osap-admin-token", access_token: accessToken }, chorusOrigin);
    } catch {
      // ignore cross-origin transient error while iframe is loading
    }
  };

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== chorusOrigin) return;
      if (event.data && event.data.type === "chorus-embed-ready") {
        pushToken();
      }
    };
    window.addEventListener("message", onMessage);
    pushToken();
    return () => window.removeEventListener("message", onMessage);
  }, [accessToken, chorusOrigin]);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-xl font-semibold text-osap-ink">Entidades</h1>
          <p className="text-xs text-osap-muted">
            Gestión directa sobre las tablas de Chorus (única fuente de verdad para entidades,
            voces, instrumentos, cargos, roles y miembros).
          </p>
        </div>
        <a
          href={embedUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="rounded-lg border border-osap-border bg-osap-surface px-3 py-1.5 text-xs font-medium text-osap-ink hover:bg-osap-bg"
        >
          Abrir en pestaña aparte ↗
        </a>
      </div>

      <div className="overflow-hidden rounded-xl border border-osap-border bg-white shadow-sm">
        <iframe
          ref={iframeRef}
          src={embedUrl}
          title="Administración de entidades (Chorus)"
          onLoad={pushToken}
          className="block w-full border-0"
          style={{ minHeight: "calc(100vh - 210px)" }}
        />
      </div>
    </div>
  );
}

export default AdminEntitiesPage;
