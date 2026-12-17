import type { MouseEvent, ReactNode } from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Link, NavLink, Outlet, useLocation, useSearchParams } from "react-router-dom";
import { authClient } from "../api/AuthClient";
import { initAnalytics } from "../analytics/ga";
import { trackPageView } from "../analytics/gtm";
import { AdSlot } from "../components/AdSlot";
import { CookieConsent, openCookiePreferences } from "../consent/CookieConsent";
import { DarkModeToggle } from "../components/DarkModeToggle";
import { GlobalSearch } from "../components/GlobalSearch";
import { LanguageSelect } from "../components/LanguageSelect";
import { LoginForm } from "../components/LoginForm";
import { RegisterForm } from "../components/RegisterForm";
import { useOidcLogin } from "../components/useOidcLogin";
import { useI18n } from "../i18n/I18n";
import type { TKey } from "../i18n/translations";
import { useSeo } from "../seo/useSeo";
import { blogHomeUrl, blogLogoutUrl, blogSessionUrl } from "../lib/blog";
import { chorusSessionUrl } from "../lib/chorus";
import { useAuth } from "../state/auth";
import { useNotifications } from "../state/notifications";
import { useSystem } from "../state/system";

function submitBlogSessionHandoff(accessToken: string, next = "/admin") {
  const form = document.createElement("form");
  form.method = "POST";
  form.action = blogSessionUrl();
  form.hidden = true;
  const fields: Record<string, string> = { access_token: accessToken, next };
  for (const [name, value] of Object.entries(fields)) {
    const input = document.createElement("input");
    input.type = "hidden";
    input.name = name;
    input.value = value;
    form.appendChild(input);
  }
  document.body.appendChild(form);
  form.submit();
}

interface MenuLink {
  to: string;
  key?: TKey;
  label?: string;
  external?: boolean;
  newTab?: boolean;
  sessionHandoff?: boolean;
  dividerBefore?: boolean;
}

interface NavGroup {
  id: string;
  label: string;
  items: readonly MenuLink[];
}

const NAV_GROUPS: readonly NavGroup[] = [
  {
    id: "catalog",
    label: "Catálogo",
    items: [
      { to: "/obras", key: "nav.works" },
      { to: "/composers", key: "nav.composers" },
      { to: "/explore", key: "nav.explore" },
      { to: "/epochs", key: "nav.epochs", dividerBefore: true },
      { to: "/genres", key: "nav.genres" },
      { to: "/instruments", key: "nav.instruments" },
      { to: "/catalogues", key: "nav.catalogues" },
      { to: "/ensembles", key: "nav.ensembles" },
    ],
  },
  {
    id: "community",
    label: "Comunidad",
    items: [
      { to: "/noticias", key: "nav.news" },
      { to: "/amigos/eventos", key: "nav.events" },
      {
        to: blogHomeUrl(),
        key: "nav.articles",
        external: true,
        sessionHandoff: true,
      },
      { to: "/collaborators", key: "nav.collaborators" },
    ],
  },
  {
    id: "participate",
    label: "Participar",
    items: [
      { to: "/convertir-pdf", label: "Convertir PDF a MusicXML" },
      { to: "/mis/aportaciones", label: "Mis aportaciones" },
      { to: "/activity", key: "nav.activity" },
      { to: "/corrections?kind=contact", key: "nav.contact", dividerBefore: true },
      { to: "/manual-omr.html", label: "Manual conversor PDF → MXL", external: true, newTab: true },
      { to: "/manual/", key: "nav.manual", external: true, newTab: true },
      { to: "/about", key: "nav.about" },
      { to: "/support", key: "nav.support" },
    ],
  },
];

function ChevronDown({ open }: { open: boolean }) {
  return (
    <svg
      width="13"
      height="13"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={`transition-transform ${open ? "rotate-180" : ""}`}
    >
      <path d="m6 9 6 6 6-6" />
    </svg>
  );
}

function DesktopDropdown({
  group,
  isOpen,
  onToggle,
  onClose,
}: {
  group: NavGroup;
  isOpen: boolean;
  onToggle: () => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const token = useAuth((s) => s.accessToken);
  const labelFor = (item: MenuLink) => (item.key ? t(item.key) : (item.label ?? ""));

  const handleBlogClick = (event: MouseEvent<HTMLAnchorElement>, item: MenuLink) => {
    if (item.sessionHandoff && token) {
      event.preventDefault();
      submitBlogSessionHandoff(token, "/admin");
    }
    onClose();
  };

  return (
    <div className="relative">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={isOpen}
        className={`inline-flex items-center gap-1 whitespace-nowrap rounded-lg px-2.5 py-1.5 text-sm font-medium transition ${
          isOpen ? "bg-white/15 text-[#ffe29a]" : "text-white/90 hover:bg-white/10 hover:text-white"
        }`}
      >
        <span>{group.label}</span>
        <ChevronDown open={isOpen} />
      </button>

      {isOpen ? (
        <div className="absolute left-0 top-full z-40 mt-2 w-56 rounded-xl border border-osap-border bg-osap-surface p-1.5 text-osap-ink shadow-xl">
          {group.items.map((item) => {
            const text = labelFor(item);
            const cls =
              "block w-full rounded-lg px-3 py-2 text-left text-sm font-medium text-osap-ink transition hover:bg-osap-accent-soft hover:text-osap-accent";
            return (
              <div key={item.to}>
                {item.dividerBefore ? <hr className="my-1 border-osap-border" /> : null}
                {item.external ? (
                  <a
                    href={item.sessionHandoff ? blogHomeUrl() : item.to}
                    target={item.newTab ? "_blank" : undefined}
                    rel={item.newTab ? "noopener noreferrer" : undefined}
                    onClick={(e) => handleBlogClick(e, item)}
                    className={cls}
                  >
                    {text}
                  </a>
                ) : (
                  <NavLink to={item.to} onClick={onClose} className={cls}>
                    {text}
                  </NavLink>
                )}
              </div>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

function TopBar() {
  const { t } = useI18n();
  const { user, logout, isAdmin } = useAuth();
  const [loginOpen, setLoginOpen] = useState(false);
  const [authMode, setAuthMode] = useState<"login" | "register">("login");
  const [openMenu, setOpenMenu] = useState<string | null>(null);
  const [mobileOpen, setMobileOpen] = useState(false);
  const navRef = useRef<HTMLDivElement>(null);
  const location = useLocation();
  const blogReturnKey = "osap.blog.return_to";

  const handoffToBlog = useCallback(async () => {
    if (sessionStorage.getItem(blogReturnKey) !== "blog") return false;
    sessionStorage.removeItem(blogReturnKey);
    let token = useAuth.getState().accessToken;
    if (!token) return false;
    try {
      await authClient.me(token);
    } catch {
      await useAuth.getState().refreshSession();
      token = useAuth.getState().accessToken;
    }
    if (!token) return false;
    submitBlogSessionHandoff(token, "/admin");
    return true;
  }, []);

  const { start: startOidc, error: oidcError } = useOidcLogin(handoffToBlog);
  const { unread, load: loadNotifications } = useNotifications();
  const [searchParams, setSearchParams] = useSearchParams();
  const token = useAuth((s) => s.accessToken);

  useEffect(() => {
    if (user) void loadNotifications();
  }, [user, loadNotifications]);

  useEffect(() => {
    setOpenMenu(null);
    setMobileOpen(false);
  }, [location.pathname, location.search]);

  useEffect(() => {
    const onDocClick = (e: globalThis.MouseEvent) => {
      if (navRef.current && !navRef.current.contains(e.target as Node)) {
        setOpenMenu(null);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpenMenu(null);
        setMobileOpen(false);
      }
    };
    document.addEventListener("mousedown", onDocClick);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDocClick);
      document.removeEventListener("keydown", onKey);
    };
  }, []);

  useEffect(() => {
    const mode = searchParams.get("auth");
    if (mode !== "login" && mode !== "register") return;
    if (searchParams.get("return_to") === "blog") {
      sessionStorage.setItem(blogReturnKey, "blog");
    }
    setAuthMode(mode);
    setLoginOpen(true);
    const next = new URLSearchParams(searchParams);
    next.delete("auth");
    setSearchParams(next, { replace: true });
  }, [searchParams, setSearchParams]);

  useEffect(() => {
    if (user) void handoffToBlog();
  }, [user, handoffToBlog]);

  const finishAuth = () => {
    void (async () => {
      const handedOff = await handoffToBlog();
      if (!handedOff) setLoginOpen(false);
    })();
  };

  const openAuth = () => {
    void (async () => {
      const opened = await startOidc();
      if (!opened) setLoginOpen(true);
    })();
  };

  const labelFor = (item: MenuLink) => (item.key ? t(item.key) : (item.label ?? ""));

  return (
    <header ref={navRef} className="osap-topbar sticky top-0 z-30 border-b border-white/10 shadow-sm">
      <div className="mx-auto flex w-full max-w-[1520px] items-center justify-between gap-2 px-3 py-2.5 lg:px-4">
        {/* Izquierda: Hamburguesa móvil + Marca */}
        <div className="flex min-w-0 items-center gap-1.5 lg:shrink-0">
          <button
            type="button"
            onClick={() => setMobileOpen((v) => !v)}
            aria-label={t("nav.menu")}
            aria-expanded={mobileOpen}
            className="rounded-lg border border-white/20 p-2 text-white hover:bg-white/10 lg:hidden"
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <path d="M4 7h16M4 12h16M4 17h16" />
            </svg>
          </button>

          <Link to="/" className="flex min-w-0 items-center gap-1.5 sm:shrink-0 sm:gap-2">
            <img
              src="/android-chrome-192x192.png"
              alt=""
              width={30}
              height={30}
              className="h-7 w-7 shrink-0 rounded-lg bg-white/95 p-0.5 sm:h-8 sm:w-8"
            />
            <span className="truncate font-display text-base tracking-tight text-white sm:text-xl">
              {t("app.name")}
            </span>
          </Link>

          {/* Navegación principal (4 entradas limpias con desplegables) */}
          <nav aria-label="Navegación principal" className="ml-1.5 hidden shrink-0 items-center gap-0.5 lg:flex">
            {NAV_GROUPS.map((group) => (
              <DesktopDropdown
                key={group.id}
                group={group}
                isOpen={openMenu === group.id}
                onToggle={() => setOpenMenu((cur) => (cur === group.id ? null : group.id))}
                onClose={() => setOpenMenu(null)}
              />
            ))}
            <a
              href={chorusSessionUrl()}
              target="_blank"
              rel="noopener noreferrer"
              referrerPolicy="no-referrer"
              className="inline-flex items-center gap-1 whitespace-nowrap rounded-lg px-2 py-1.5 text-sm font-medium text-[#bfead8] transition hover:bg-white/10 hover:text-white"
            >
              {t("nav.chorus")}
            </a>
          </nav>
        </div>

        {/* Centro: Buscador flexible (encoge suavemente sin pisar Chorus ni sesión) */}
        <div className="hidden min-w-[120px] max-w-[220px] flex-1 text-osap-ink xl:block 2xl:max-w-[260px]">
          <GlobalSearch />
        </div>

        {/* Derecha: utilidades + sesión */}
        <div className="flex shrink-0 items-center gap-1.5">

          {user ? (
            <Link
              to="/notifications"
              aria-label={t("notifications.title")}
              title={t("notifications.title")}
              className="relative hidden rounded-full border border-white/20 p-2 text-white/90 hover:bg-white/10 hover:text-white sm:inline-flex"
            >
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9" />
                <path d="M13.73 21a2 2 0 0 1-3.46 0" />
              </svg>
              {unread > 0 ? (
                <span className="absolute -right-1 -top-1 rounded-full bg-[#f2c968] px-1.5 text-[10px] font-bold text-[#1a0d30]">
                  {unread}
                </span>
              ) : null}
            </Link>
          ) : null}

          <a
            href="/manual/"
            target="_blank"
            rel="noopener noreferrer"
            aria-label={t("nav.manual")}
            title={t("nav.manual")}
            className="hidden h-8 w-8 items-center justify-center rounded-full border border-white/25 text-xs font-bold text-white/90 transition hover:bg-white/15 hover:text-[#ffe29a] sm:inline-flex"
          >
            ?
          </a>
          <div className="hidden text-osap-ink sm:block">
            <LanguageSelect />
          </div>
          <div className="hidden text-white sm:block">
            <DarkModeToggle />
          </div>

          {user === null ? (
            <div className="relative">
              <button
                onClick={openAuth}
                className="whitespace-nowrap rounded-full bg-[#f2c968] px-3 py-1.5 text-xs font-semibold text-[#1a0d30] shadow-sm transition hover:bg-[#f7d88a] sm:px-3.5 sm:text-sm"
              >
                {t("auth.login")}
              </button>
              {oidcError && (
                <p className="absolute right-0 top-full z-20 mt-1 w-60 rounded bg-white p-1.5 text-right text-xs text-red-600 shadow">
                  {oidcError}
                </p>
              )}
              {loginOpen && (
                <div className="absolute right-0 top-full z-40 mt-2 w-64 rounded-xl border border-osap-border bg-osap-surface p-3 text-osap-ink shadow-xl">
                  <div className="mb-2 flex gap-2 text-sm">
                    <button
                      type="button"
                      onClick={() => setAuthMode("login")}
                      className={authMode === "login" ? "font-semibold text-osap-accent" : "text-osap-muted"}
                    >
                      {t("auth.login")}
                    </button>
                    <button
                      type="button"
                      onClick={() => setAuthMode("register")}
                      className={authMode === "register" ? "font-semibold text-osap-accent" : "text-osap-muted"}
                    >
                      {t("auth.register")}
                    </button>
                  </div>
                  {authMode === "login" ? (
                    <LoginForm onDone={finishAuth} />
                  ) : (
                    <RegisterForm onDone={finishAuth} />
                  )}
                </div>
              )}
            </div>
          ) : (
            <div className="flex items-center gap-1 sm:gap-1.5">
              <Link
                to="/account"
                className="max-w-[5.5rem] truncate rounded-full border border-white/25 bg-white/10 px-2.5 py-1 text-xs text-white hover:bg-white/20 sm:max-w-[9rem] sm:px-3 sm:text-sm"
                title="Mi cuenta"
              >
                {user.name || user.email || "…"}
              </Link>
              {isAdmin() && (
                <Link
                  to="/admin"
                  className="rounded-full bg-[#f2c968] px-2.5 py-1 text-[11px] font-semibold text-[#1a0d30] hover:bg-[#f7d88a] sm:px-3 sm:text-xs"
                >
                  {t("admin.title")}
                </Link>
              )}
              <button
                onClick={() => {
                  logout();
                  for (const key of Object.keys(localStorage)) {
                    if (key.startsWith("osap.blog.draft.")) localStorage.removeItem(key);
                  }
                  window.location.assign(blogLogoutUrl(`${window.location.origin}/`));
                }}
                className="hidden whitespace-nowrap rounded-full border border-white/25 px-2.5 py-1 text-xs text-white/90 hover:bg-white/10 sm:inline-block"
              >
                {t("auth.logout")}
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Cajón móvil desplegable */}
      {mobileOpen ? (
        <div className="border-t border-white/10 bg-[#1a0d30] px-4 pb-5 pt-3 lg:hidden">
          <div className="mb-3 text-osap-ink">
            <GlobalSearch />
          </div>
          <div className="grid gap-4 sm:grid-cols-3">
            {NAV_GROUPS.map((group) => (
              <div key={group.id}>
                <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-widest text-[#ffe29a]">
                  {group.label}
                </p>
                <ul className="space-y-1">
                  {group.items.map((item) => {
                    const text = labelFor(item);
                    const cls = "block rounded px-2 py-1 text-sm text-white/90 hover:bg-white/10 hover:text-white";
                    return (
                      <li key={item.to}>
                        {item.external ? (
                          <a
                            href={item.sessionHandoff ? blogHomeUrl() : item.to}
                            target={item.newTab ? "_blank" : undefined}
                            rel={item.newTab ? "noopener noreferrer" : undefined}
                            onClick={(e) => {
                              if (item.sessionHandoff && token) {
                                e.preventDefault();
                                submitBlogSessionHandoff(token, "/admin");
                              }
                              setMobileOpen(false);
                            }}
                            className={cls}
                          >
                            {text}
                          </a>
                        ) : (
                          <NavLink to={item.to} onClick={() => setMobileOpen(false)} className={cls}>
                            {text}
                          </NavLink>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
          </div>
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-white/10 pt-3">
            <div className="flex flex-wrap items-center gap-2">
              <a
                href={chorusSessionUrl()}
                target="_blank"
                rel="noopener noreferrer"
                referrerPolicy="no-referrer"
                className="rounded-lg bg-[#1d4537] px-3 py-1.5 text-sm font-medium text-[#d7f5e8]"
              >
                {t("nav.chorus")} →
              </a>
              {user ? (
                <>
                  <Link
                    to="/notifications"
                    onClick={() => setMobileOpen(false)}
                    className="rounded-lg border border-white/25 px-3 py-1.5 text-xs text-white/90 sm:hidden"
                  >
                    {t("notifications.title")}{unread > 0 ? ` (${unread})` : ""}
                  </Link>
                  <button
                    type="button"
                    onClick={() => {
                      logout();
                      window.location.assign(blogLogoutUrl(`${window.location.origin}/`));
                    }}
                    className="rounded-lg border border-white/25 px-3 py-1.5 text-xs text-white/90"
                  >
                    {t("auth.logout")}
                  </button>
                </>
              ) : null}
            </div>
            <div className="flex items-center gap-2 sm:hidden">
              <div className="text-osap-ink">
                <LanguageSelect />
              </div>
              <div className="text-white">
                <DarkModeToggle />
              </div>
            </div>
          </div>
        </div>
      ) : null}
    </header>
  );
}

export function Footer() {
  const { t } = useI18n();
  return (
    <footer className="border-t border-osap-border py-5 text-center text-xs text-osap-muted">
      <div className="mx-auto max-w-6xl px-4">
        {t("app.name")} · {t("app.subtitle")} — {t("app.poweredBy")} ·{" "}
        <Link to="/about/how-it-works" className="text-osap-accent hover:underline">
          {t("nav.howItWorks")}
        </Link>
        {" · "}
        <Link to="/herramientas" className="text-osap-accent hover:underline">
          Herramientas
        </Link>
        {" · "}
        <Link to="/colecciones" className="text-osap-accent hover:underline">
          Colecciones
        </Link>
        {" · "}
        <Link to="/para-compositores" className="text-osap-accent hover:underline">
          Para compositores
        </Link>
        {" · "}
        <Link to="/collaborators" className="text-osap-accent hover:underline">
          {t("nav.collaborators")}
        </Link>
        {" · "}
        <a href="/manual/" target="_blank" rel="noopener" className="text-osap-accent hover:underline">
          {t("nav.manual")}
        </a>
        {" · "}
        <Link to="/support" className="text-osap-accent hover:underline">
          {t("nav.support")}
        </Link>
        {" · "}
        <Link to="/aviso-legal" className="text-osap-accent hover:underline">
          Aviso legal
        </Link>
        {" · "}
        <Link to="/aviso-legal#retirada" className="text-osap-accent hover:underline">
          Retirada de contenido
        </Link>
        {" · "}
        <Link to="/privacidad" className="text-osap-accent hover:underline">
          Privacidad
        </Link>
        {" · "}
        <Link to="/cookies" className="text-osap-accent hover:underline">
          Cookies
        </Link>
        {" · "}
        <button
          type="button"
          onClick={() => openCookiePreferences()}
          className="text-osap-accent hover:underline"
        >
          Configurar cookies
        </button>
        <span className="mt-1.5 block text-[11px] text-osap-muted">
          {t("app.name")} v{__APP_VERSION__}
        </span>
      </div>
    </footer>
  );
}

export function StorageBanner() {
  const { t } = useI18n();
  const health = useSystem((s) => s.health);
  const load = useSystem((s) => s.load);
  useEffect(() => {
    if (!health) void load();
  }, [health, load]);
  if (!health || !health.read_only) return null;
  return (
    <div
      data-testid="storage-banner"
      className="bg-amber-300 px-4 py-1 text-center text-xs font-medium text-amber-900"
    >
      {t("system.readOnlyRemote")}
    </div>
  );
}

export function Layout(): ReactNode {
  useSeo();
  const location = useLocation();
  const showFooterAd = !["/admin", "/auth", "/account"].some((prefix) =>
    location.pathname.startsWith(prefix),
  );

  useEffect(() => {
    initAnalytics();
  }, []);
  useEffect(() => {
    trackPageView(location.pathname);
  }, [location.pathname]);

  return (
    <div className="osap-score-bg flex min-h-screen flex-col overflow-x-clip text-osap-ink">
      <StorageBanner />
      <TopBar />
      <main className="mx-auto my-0 w-full max-w-6xl flex-1 rounded-none border-y border-osap-border bg-osap-surface px-3.5 py-5 shadow-card sm:my-7 sm:rounded-2xl sm:border sm:px-8 sm:py-8">
        <Outlet />
        {showFooterAd ? (
          <AdSlot
            placement="content_bottom"
            pageType="static_page"
            fallbackPlacement="footer"
            minHeight={180}
            maxAds={4}
            className="mx-auto mt-8 w-full max-w-[900px]"
          />
        ) : null}
      </main>
      <Footer />
      <CookieConsent />
    </div>
  );
}
