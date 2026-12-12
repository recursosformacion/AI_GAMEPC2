// Layout de administración a pantalla completa: menú vertical izquierdo permanente
// (solo visible para admins). Los hijos se renderizan en <Outlet/> a ancho completo.
//
// La navegación agrupa por función administrativa (no por implementación de BD). Los
// ítems de storage abren la capa web de osap-storage con un service token `storage:admin`:
// páginas curadas (/admin/maestros, /admin/obras) y el SPA de mantenimiento
// (/admin/representations, /admin/t/<tabla>, /admin/ multimantenimiento).

import type { ReactNode } from "react";
import { Link, NavLink, Outlet, useNavigate } from "react-router-dom";
import { apiClient } from "../api/ApiClient";
import { submitAdminHandoff } from "../lib/adminHandoff";
import { blogSessionUrl } from "../lib/blog";
import { useI18n } from "../i18n/I18n";
import type { TKey } from "../i18n/translations";
import { useOidcLogin } from "../components/useOidcLogin";
import { useAuth } from "../state/auth";

interface AdminItem {
  to?: string;
  key?: TKey;
  label?: string;
  end?: boolean;
  title?: string;
  /** Sección de la web de storage a abrir con service token (composers|works|tables|
   *  representations|mantenimiento|multimantenimiento|table:<tabla>). */
  storage?: string;
  /** Sección de la web de mantenimiento de osap-support a abrir con service token. */
  support?: string;
  /** Panel de mantenimiento de publicidad. */
  ads?: string;
  /** Abre el administrador del blog independiente (osap-blog) con handoff SSO. */
  blog?: boolean;
  children?: AdminItem[];
}

interface AdminSection {
  caption?: string;
  danger?: boolean;
  items: AdminItem[];
}

const SECTIONS: AdminSection[] = [
  {
    caption: "Panel",
    items: [
      { to: "/admin", key: "admin.resumen", end: true },
      { to: "/admin/funnel", label: "Estadísticas" },
      { to: "/admin/jobs", key: "jobs" },
    ],
  },
  {
    caption: "Comunidad y negocio",
    items: [
      { to: "/admin/users", key: "adminUsers.title" },
      { to: "/admin/entities", label: "Entidades" },
      { to: "/admin/amigos/eventos", key: "nav.events" },
      { blog: true, label: "Blog OSAP" },
      { to: "/admin/amigos/blog", label: "Blog de Amigos" },
      { to: "/admin/amigos/autorizaciones", label: "Autorizaciones" },
      { ads: "admin", label: "Publicidad" },
      { to: "/admin/payments", key: "admin.paymentsTitle" },
      { to: "/admin/quota", key: "admin.quota" },
    ],
  },
  {
    caption: "Moderación",
    items: [
      { to: "/admin/contributions", label: "Aportaciones" },
      { to: "/admin/corrections", key: "admin.corrections" },
      { to: "/admin/source-suggestions", key: "admin.sourceSuggestions" },
      { to: "/admin/work-person-ai", label: "Atribución IA (revisión)" },
    ],
  },
  {
    caption: "Catálogo (Storage)",
    items: [
      {
        label: "Personas",
        children: [
          { storage: "composers", label: "Maestro personas" },
          { to: "/admin/composers", key: "admin.composersFusion" },
          { to: "/admin/aliases", key: "admin.aliases" },
        ],
      },
      {
        label: "Obras",
        children: [
          { storage: "works", label: "Obras" },
          { storage: "representations", label: "Representaciones" },
          { storage: "work-persons", label: "Obras → Personas" },
          { to: "/admin/providers", key: "admin.providersAdmin" },
        ],
      },
      {
        label: "Tablas maestras",
        children: [
          { storage: "table:instruments", label: "Instrumentos" },
          { storage: "table:instrument_categories", label: "Tipos de instrumentos" },
          { storage: "table:catalog", label: "Catálogos" },
          { storage: "table:category", label: "Categoría" },
          { storage: "table:ensembles", label: "Ensembles" },
          { storage: "table:epochs", label: "Épocas" },
          { storage: "table:genres", label: "Géneros" },
          { storage: "table:genre_mappings", label: "Mapeado de géneros" },
          { storage: "table:languages", label: "Lenguas" },
        ],
      },
    ],
  },
  {
    caption: "Emergencias",
    danger: true,
    items: [
      {
        storage: "multimantenimiento",
        key: "admin.storageMaint",
        title: "Acceso directo avanzado a bases de datos y tablas (usar con precaución)",
      },
    ],
  },
];

export function AdminLayout(): ReactNode {
  const { t } = useI18n();
  const isAdmin = useAuth((s) => s.isAdmin());
  const authenticated = useAuth((s) => s.isAuthenticated());
  const { start: startLogin } = useOidcLogin();
  const logout = useAuth((s) => s.logout);
  const navigate = useNavigate();

  const openStorage = (section: string) => {
    // Abrir la ventana dentro del gesto del usuario; el handoff se completa después por POST.
    const target = `osap-storage-${Date.now()}`;
    const popup = window.open("about:blank", target);
    if (!popup) {
      window.alert("El navegador ha bloqueado la ventana de osap-storage.");
      return;
    }
    popup.opener = null;
    void (async () => {
      try {
        const handoff = await apiClient.createStorageWebHandoff(section);
        if (!submitAdminHandoff(handoff, target)) {
          throw new Error("el navegador no pudo enviar el formulario de sesión");
        }
      } catch (error) {
        popup.close();
        const detail = error instanceof Error ? error.message : String(error);
        window.alert(`osap-storage admin no disponible · not available: ${detail}`);
      }
    })();
  };

  const openAds = () => {
    const target = `ai-publicidad-${Date.now()}`;
    const popup = window.open("about:blank", target);
    if (!popup) {
      window.alert("El navegador ha bloqueado la ventana de publicidad.");
      return;
    }
    popup.opener = null;
    void (async () => {
      try {
        const handoff = await apiClient.createAdsWebHandoff();
        if (!submitAdminHandoff(handoff, target)) {
          throw new Error("el navegador no pudo enviar el formulario de sesión");
        }
      } catch (error) {
        popup.close();
        const detail = error instanceof Error ? error.message : String(error);
        window.alert(`ai_publicidad admin no disponible · not available: ${detail}`);
      }
    })();
  };

  const openBlog = () => {
    const token = useAuth.getState().accessToken;
    if (!token) {
      void startLogin();
      return;
    }
    // POST de sesión al blog en la misma pestaña; el blog valida Origin y
    // redirige a su escritorio. No se pasa refresh token.
    const form = document.createElement("form");
    form.method = "POST";
    form.action = blogSessionUrl();
    form.hidden = true;
    for (const [name, value] of Object.entries({
      access_token: token,
      next: "/admin",
    })) {
      const input = document.createElement("input");
      input.type = "hidden";
      input.name = name;
      input.value = value;
      form.append(input);
    }
    document.body.append(form);
    form.submit();
  };

  const openSupport = (section: string) => {
    const target = `osap-support-${Date.now()}`;
    const popup = window.open("about:blank", target);
    if (!popup) {
      window.alert("El navegador ha bloqueado la ventana de osap-support.");
      return;
    }
    popup.opener = null;
    void (async () => {
      try {
        const handoff = await apiClient.createSupportWebHandoff(section);
        if (!submitAdminHandoff(handoff, target)) {
          throw new Error("el navegador no pudo enviar el formulario de sesión");
        }
      } catch (error) {
        popup.close();
        const detail = error instanceof Error ? error.message : String(error);
        window.alert(`osap-support admin no disponible · not available: ${detail}`);
      }
    })();
  };

  const label = (item: AdminItem): string => item.label ?? (item.key ? t(item.key) : "");
  const itemKey = (item: AdminItem): string =>
    (item.to ??
      item.storage ??
      item.support ??
      item.ads ??
      (item.blog ? "blog" : "")) + label(item);

  if (!authenticated) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-3 osap-score-bg text-osap-ink">
        <p className="text-sm text-osap-muted">{t("admin.loginRequired")}</p>
        <button
          type="button"
          onClick={() => void startLogin()}
          className="rounded-md bg-osap-accent px-4 py-2 text-sm font-medium text-white hover:bg-osap-accent/90"
        >
          {t("auth.login")}
        </button>
        <Link to="/" className="text-sm text-osap-accent hover:underline">
          {t("nav.home")}
        </Link>
      </div>
    );
  }

  if (!isAdmin) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-3 osap-score-bg text-osap-ink">
        <p className="text-sm text-osap-muted">{t("admin.accessDenied")}</p>
        <Link to="/" className="text-sm text-osap-accent hover:underline">
          {t("nav.home")}
        </Link>
      </div>
    );
  }

  function renderLeaf(item: AdminItem): ReactNode {
    if (item.to) {
      return (
        <NavLink
          to={item.to}
          end={item.end}
          title={item.title}
          className={({ isActive }) =>
            `block rounded px-3 py-1.5 text-sm font-bold ${
              isActive
                ? "bg-osap-accent text-white"
                : "text-osap-muted hover:bg-osap-border hover:text-osap-ink"
            }`
          }
        >
          {label(item)}
        </NavLink>
      );
    }
    return (
      <button
        type="button"
        onClick={() =>
          item.blog
            ? openBlog()
            : item.ads
              ? openAds()
              : item.support
                ? openSupport(item.support)
                : openStorage(item.storage ?? "multimantenimiento")
        }
        title={item.title}
        className="block w-full rounded px-3 py-1.5 text-left text-sm font-bold text-osap-muted hover:bg-osap-border hover:text-osap-ink"
      >
        {label(item)}
      </button>
    );
  }

  return (
    <div className="osap-score-bg flex h-screen overflow-hidden text-osap-ink">
      <aside className="flex w-64 shrink-0 flex-col border-r border-osap-border bg-osap-bg">
        <div className="flex items-center justify-between border-b border-osap-border px-4 py-3">
          <span className="text-base font-bold text-osap-accent">{t("admin.title")}</span>
          <Link to="/" className="text-xs text-osap-muted hover:text-osap-accent">
            {t("nav.home")} ↗
          </Link>
        </div>
        <nav className="flex-1 overflow-y-auto px-2 py-3">
          {SECTIONS.filter((s) => s.items.length).map((section, i) => (
            <div
              key={i}
              className={
                section.danger
                  ? "mt-5 rounded-lg border border-amber-500/40 bg-amber-500/10 p-2"
                  : "mb-4"
              }
            >
              {section.caption && (
                <p
                  className={
                    section.danger
                      ? "px-2 pb-1 text-[11px] font-bold uppercase tracking-wide text-amber-600 dark:text-amber-400"
                      : "px-2 pb-1 text-[11px] font-medium uppercase tracking-wide text-osap-muted"
                  }
                >
                  {section.caption}
                </p>
              )}
              <ul className="space-y-0.5">
                {section.items.map((item) => (
                  <li key={itemKey(item)}>
                    {item.children ? (
                      <details className="group">
                        <summary className="flex cursor-pointer list-none items-center justify-between rounded px-3 py-1.5 text-sm font-bold text-osap-muted hover:bg-osap-border hover:text-osap-ink">
                          <span>{label(item)}</span>
                          <span className="text-[10px] transition-transform group-open:rotate-90">▶</span>
                        </summary>
                        <ul className="mt-0.5 space-y-0.5 pl-3">
                          {item.children.map((child) => (
                            <li key={itemKey(child)}>{renderLeaf(child)}</li>
                          ))}
                        </ul>
                      </details>
                    ) : (
                      renderLeaf(item)
                    )}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </nav>
        <div className="border-t border-osap-border p-3">
          <button
            type="button"
            onClick={() => {
              logout();
              navigate("/");
            }}
            className="w-full rounded border border-osap-border px-3 py-1.5 text-sm hover:bg-osap-bg"
          >
            {t("auth.logout")}
          </button>
        </div>
      </aside>
      <main className="min-w-0 flex-1 overflow-y-auto p-6">
        <div className="mx-auto max-w-6xl">
          <Outlet />
        </div>
      </main>
    </div>
  );
}

