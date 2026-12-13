// Layout de administración a pantalla completa: menú vertical izquierdo permanente
// (solo visible para admins). Los hijos se renderizan en <Outlet/> a ancho completo.
//
// La navegación agrupa por función administrativa (no por implementación de BD). Los
// ítems de storage abren la capa web de osap-storage con un service token `storage:admin`:
// páginas curadas (/admin/maestros, /admin/obras) y el SPA de mantenimiento
// (/admin/representations, /admin/t/<tabla>, /admin/ multimantenimiento).

import { useMemo, useState, type ReactNode } from "react";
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
          { storage: "table:persons_identity", label: "Identidades externas" },
          { storage: "table:persons_evidence", label: "Evidencias de personas" },
          { storage: "table:works_person_import", label: "Importación personas" },
        ],
      },
      {
        label: "Obras y recursos",
        children: [
          { storage: "works", label: "Obras" },
          { storage: "representations", label: "Representaciones" },
          { storage: "work-persons", label: "Obras → Personas" },
          { storage: "table:works_resources", label: "Recursos de obras" },
          { storage: "table:resources", label: "Recursos" },
          { storage: "table:files", label: "Ficheros" },
          { storage: "table:storage_locations", label: "Ubicaciones storage" },
          { to: "/admin/providers", key: "admin.providersAdmin" },
        ],
      },
      {
        label: "Tablas maestras",
        children: [
          { storage: "table:instruments", label: "Instrumentos" },
          { storage: "table:instrument_categories", label: "Tipos de instrumentos" },
          { storage: "table:voices", label: "Voces" },
          { storage: "table:ensembles", label: "Ensembles" },
          { storage: "table:ensembles_aliases", label: "Alias ensembles" },
          { storage: "table:catalog", label: "Catálogos" },
          { storage: "table:category", label: "Categorías" },
          { storage: "table:roles", label: "Roles" },
          { storage: "table:epochs", label: "Épocas" },
          { storage: "table:genres", label: "Géneros" },
          { storage: "table:genre_mappings", label: "Mapeado de géneros" },
          { storage: "table:languages", label: "Lenguas" },
          { storage: "table:tag_work", label: "Etiquetas" },
          { storage: "table:canonical_rules", label: "Reglas canónicas y léxico" },
          { storage: "table:curated_collections", label: "Colecciones SEO" },
        ],
      },
      {
        label: "Autoridades y revisión",
        children: [
          { storage: "table:rism_persons", label: "RISM Personas" },
          { storage: "table:rism_person_names", label: "RISM Nombres" },
          { storage: "table:rism_sources", label: "RISM Fuentes" },
          { storage: "table:enrichment_candidates", label: "Candidatos enriquec." },
          { storage: "table:enrichment_applied", label: "Enriquec. aplicado" },
          { storage: "table:review_items", label: "Elementos revisión" },
          { storage: "table:review_decisions", label: "Decisiones revisión" },
          { storage: "table:work_attribution_audit", label: "Auditoría atribución" },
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
  const [menuQuery, setMenuQuery] = useState("");
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>(() => {
    try {
      const saved = window.localStorage.getItem("osap_admin_nav_collapsed");
      return saved ? (JSON.parse(saved) as Record<string, boolean>) : {};
    } catch {
      return {};
    }
  });
  const toggleSection = (key: string) => {
    setCollapsed((prev) => {
      const next = { ...prev, [key]: !prev[key] };
      try {
        window.localStorage.setItem("osap_admin_nav_collapsed", JSON.stringify(next));
      } catch {
        // ignore storage errors
      }
      return next;
    });
  };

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

  const normalizedQuery = menuQuery.trim().toLowerCase();
  const filteredSections = useMemo(() => {
    if (!normalizedQuery) return SECTIONS.filter((s) => s.items.length > 0);
    const matchItem = (item: AdminItem): boolean => {
      const text = `${label(item)} ${item.storage ?? ""} ${item.to ?? ""}`.toLowerCase();
      return text.includes(normalizedQuery);
    };
    return SECTIONS.map((section) => {
      const items: AdminItem[] = [];
      for (const item of section.items) {
        if (item.children) {
          if (matchItem(item)) {
            items.push(item);
          } else {
            const matchedChildren = item.children.filter(matchItem);
            if (matchedChildren.length > 0) {
              items.push({ ...item, children: matchedChildren });
            }
          }
        } else if (matchItem(item)) {
          items.push(item);
        }
      }
      return { ...section, items };
    }).filter((s) => s.items.length > 0);
  }, [normalizedQuery, t]);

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
        <div className="border-b border-osap-border px-2.5 py-2">
          <input
            type="search"
            value={menuQuery}
            onChange={(e) => setMenuQuery(e.target.value)}
            placeholder="Filtrar menú o tabla…"
            aria-label="Filtrar menú de administración"
            className="w-full rounded border border-osap-border bg-osap-surface px-2.5 py-1 text-xs text-osap-ink placeholder:text-osap-muted focus:border-osap-accent focus:outline-none"
          />
        </div>
        <nav className="flex-1 overflow-y-auto px-2 py-2.5">
          {filteredSections.map((section, i) => {
            const secKey = section.caption ?? String(i);
            const isCollapsed = !normalizedQuery && !section.danger && Boolean(collapsed[secKey]);
            return (
              <div
                key={secKey}
                className={
                  section.danger
                    ? "mt-4 rounded-lg border border-amber-500/40 bg-amber-500/10 p-2"
                    : "mb-3"
                }
              >
                {section.caption && (
                  <button
                    type="button"
                    onClick={() => !section.danger && toggleSection(secKey)}
                    className={
                      section.danger
                        ? "flex w-full items-center justify-between px-2 pb-1 text-left text-[11px] font-bold uppercase tracking-wide text-amber-600 dark:text-amber-400"
                        : "flex w-full items-center justify-between rounded px-2 py-1 text-left text-[11px] font-semibold uppercase tracking-wide text-osap-muted hover:bg-osap-border/60 hover:text-osap-ink"
                    }
                  >
                    <span>{section.caption}</span>
                    {!section.danger && (
                      <span className="text-[9px]">{isCollapsed ? "▶" : "▼"}</span>
                    )}
                  </button>
                )}
                {!isCollapsed && (
                  <ul className="mt-0.5 space-y-0.5">
                    {section.items.map((item) => (
                      <li key={itemKey(item)}>
                        {item.children ? (
                          <details className="group" open={Boolean(normalizedQuery)}>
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
                )}
              </div>
            );
          })}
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

