// Admin · Estadísticas: visitas locales sin cookies (App · Blog · Chorus) + Funnel S0–S4.

import { useCallback, useEffect, useState } from "react";
import { apiClient, type VisitAnalyticsSummary } from "../api/ApiClient";
import type { FunnelEventCounts, FunnelMetrics } from "../api/types";

function isoDay(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function fmt(n: number | undefined | null): string {
  return (n ?? 0).toLocaleString("es-ES");
}

const COUNTRY_NAMES: Record<string, string> = {
  ES: "España",
  FR: "Francia",
  DE: "Alemania",
  IT: "Italia",
  GB: "Reino Unido",
  PT: "Portugal",
  US: "Estados Unidos",
  MX: "México",
  AR: "Argentina",
  CO: "Colombia",
  CL: "Chile",
  PE: "Perú",
  BR: "Brasil",
  CA: "Canadá",
  NL: "Países Bajos",
  BE: "Bélgica",
  CH: "Suiza",
  AT: "Austria",
  PL: "Polonia",
  AD: "Andorra",
  UY: "Uruguay",
  EC: "Ecuador",
  VE: "Venezuela",
  JP: "Japón",
  CN: "China",
  "--": "Desconocido / Local",
};

const SITE_LABELS: Record<string, string> = {
  app: "App (OSAP)",
  blog: "Blog",
  chorus: "Chorus",
  web: "Web",
};

const SITE_BADGE: Record<string, string> = {
  app: "bg-indigo-100 text-indigo-800 dark:bg-indigo-900/40 dark:text-indigo-200",
  blog: "bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-200",
  chorus: "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-200",
  web: "bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200",
};

const DEVICE_LABELS: Record<string, string> = {
  desktop: "Ordenador",
  mobile: "Móvil",
  tablet: "Tablet",
  bot: "Bot / Rastreador",
};

const REFERRER_LABELS: Record<string, string> = {
  direct: "Directo / Marcador",
  google: "Google",
  bing: "Bing",
  duckduckgo: "DuckDuckGo",
  yahoo: "Yahoo",
  yandex: "Yandex",
  ecosia: "Ecosia",
  facebook: "Facebook",
  instagram: "Instagram",
  "x.com": "X / Twitter",
  youtube: "YouTube",
  whatsapp: "WhatsApp",
  telegram: "Telegram",
  linkedin: "LinkedIn",
  chatgpt: "ChatGPT",
  perplexity: "Perplexity",
};

const EVENT_ROWS: { key: keyof FunnelEventCounts; label: string }[] = [
  { key: "anon_limit_reached", label: "Límite anónimo (S1)" },
  { key: "registered", label: "Registro (S2)" },
  { key: "user_limit_reached", label: "Límite usuario (S3)" },
  { key: "membership_activated", label: "Membresía activada (S4)" },
  { key: "membership_lapsed", label: "Membresía caducada" },
  { key: "promotion_applied", label: "Promoción aplicada" },
  { key: "promotion_reverted", label: "Promoción revocada" },
];

function countryLabel(code: string): string {
  const name = COUNTRY_NAMES[code];
  return name ? `${code} · ${name}` : code;
}

function referrerLabel(ref: string): string {
  return REFERRER_LABELS[ref] ?? ref;
}

function formatTime(iso: string): string {
  try {
    return new Date(iso).toLocaleString("es-ES", {
      day: "2-digit",
      month: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return iso.slice(0, 16);
  }
}

export function AdminFunnelPage() {
  const [tab, setTab] = useState<"visits" | "funnel">("visits");

  // --- Estado de visitas locales ---
  const [days, setDays] = useState<number>(30);
  const [site, setSite] = useState<string>("all");
  const [includeBots, setIncludeBots] = useState<boolean>(false);
  const [visits, setVisits] = useState<VisitAnalyticsSummary | null>(null);
  const [visitsLoading, setVisitsLoading] = useState(false);
  const [visitsError, setVisitsError] = useState("");

  // --- Estado de funnel S0–S4 ---
  const [from, setFrom] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() - 29);
    return isoDay(d);
  });
  const [to, setTo] = useState(() => isoDay(new Date()));
  const [funnel, setFunnel] = useState<FunnelMetrics | null>(null);
  const [funnelError, setFunnelError] = useState("");
  const [funnelLoading, setFunnelLoading] = useState(false);

  const loadVisits = useCallback(async (d: number, s: string, bots: boolean) => {
    setVisitsLoading(true);
    setVisitsError("");
    try {
      setVisits(await apiClient.getVisitAnalytics(d, s, bots));
    } catch (e) {
      setVisitsError(e instanceof Error ? e.message : "Error al cargar visitas");
    } finally {
      setVisitsLoading(false);
    }
  }, []);

  const loadFunnel = useCallback(async (start: string, end: string) => {
    setFunnelLoading(true);
    setFunnelError("");
    try {
      setFunnel(await apiClient.getFunnelMetrics(start, end));
    } catch (e) {
      setFunnelError(e instanceof Error ? e.message : "Error al cargar funnel");
    } finally {
      setFunnelLoading(false);
    }
  }, []);

  useEffect(() => {
    if (tab === "visits") {
      void loadVisits(days, site, includeBots);
    }
  }, [tab, days, site, includeBots, loadVisits]);

  useEffect(() => {
    if (tab === "funnel") {
      void loadFunnel(from, to);
    }
  }, [tab, from, to, loadFunnel]);

  const maxDayPv = visits ? Math.max(1, ...visits.by_day.map((d) => d.pageviews)) : 1;
  const totalSitePv = visits
    ? Math.max(1, visits.by_site.reduce((acc, s) => acc + s.pageviews, 0))
    : 1;

  return (
    <section className="space-y-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">Estadísticas</h1>
          <p className="mt-0.5 text-xs text-osap-muted">
            Tráfico local sin cookies (App · Blog · Chorus) y métricas internas de conversión.
          </p>
        </div>

        <div className="inline-flex rounded-lg border border-osap-border bg-osap-surface p-0.5 text-sm">
          <button
            type="button"
            onClick={() => setTab("visits")}
            className={`rounded-md px-3 py-1.5 font-medium transition ${
              tab === "visits"
                ? "bg-osap-accent text-white"
                : "text-osap-muted hover:text-osap-ink"
            }`}
          >
            Visitas (App · Blog · Chorus)
          </button>
          <button
            type="button"
            onClick={() => setTab("funnel")}
            className={`rounded-md px-3 py-1.5 font-medium transition ${
              tab === "funnel"
                ? "bg-osap-accent text-white"
                : "text-osap-muted hover:text-osap-ink"
            }`}
          >
            Funnel y descargas
          </button>
        </div>
      </header>

      {tab === "visits" ? (
        <div className="space-y-5">
          {/* Controles */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-osap-border bg-osap-surface px-3.5 py-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-medium text-osap-muted">Periodo:</span>
              {[
                { value: 1, label: "Hoy" },
                { value: 7, label: "7 días" },
                { value: 30, label: "30 días" },
                { value: 90, label: "90 días" },
              ].map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => setDays(opt.value)}
                  className={`rounded px-2.5 py-1 text-xs font-medium ${
                    days === opt.value
                      ? "bg-osap-accent text-white"
                      : "border border-osap-border text-osap-ink hover:bg-osap-bg"
                  }`}
                >
                  {opt.label}
                </button>
              ))}

              <span className="ml-2 text-xs font-medium text-osap-muted">Sitio:</span>
              {[
                { value: "all", label: "Todos" },
                { value: "app", label: "App" },
                { value: "blog", label: "Blog" },
                { value: "chorus", label: "Chorus" },
              ].map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => setSite(opt.value)}
                  className={`rounded px-2.5 py-1 text-xs font-medium ${
                    site === opt.value
                      ? "bg-osap-ink text-osap-bg"
                      : "border border-osap-border text-osap-ink hover:bg-osap-bg"
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-3">
              <label className="flex items-center gap-1.5 text-xs text-osap-muted">
                <input
                  type="checkbox"
                  checked={includeBots}
                  onChange={(e) => setIncludeBots(e.target.checked)}
                />
                Incluir bots
              </label>
              <button
                type="button"
                onClick={() => void loadVisits(days, site, includeBots)}
                disabled={visitsLoading}
                className="rounded border border-osap-border px-2.5 py-1 text-xs hover:bg-osap-bg"
              >
                {visitsLoading ? "Actualizando…" : "Actualizar"}
              </button>
            </div>
          </div>

          {visitsError && <p className="text-sm text-red-600">{visitsError}</p>}

          {visits && (
            <>
              {/* KPIs principales */}
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <div className="rounded-lg border border-osap-border bg-osap-surface p-4">
                  <p className="text-xs text-osap-muted">Visitantes únicos ({days}d)</p>
                  <p className="mt-1 text-2xl font-bold text-osap-accent">
                    {fmt(visits.totals.unique_visitors)}
                  </p>
                  <p className="mt-0.5 text-[11px] text-osap-muted">
                    Hash diario sin cookies ni IPs
                  </p>
                </div>

                <div className="rounded-lg border border-osap-border bg-osap-surface p-4">
                  <p className="text-xs text-osap-muted">Páginas vistas ({days}d)</p>
                  <p className="mt-1 text-2xl font-bold text-osap-ink">
                    {fmt(visits.totals.pageviews)}
                  </p>
                  <p className="mt-0.5 text-[11px] text-osap-muted">
                    {fmt(visits.totals.bot_pageviews)} visitas de bots filtradas
                  </p>
                </div>

                <div className="rounded-lg border border-osap-border bg-osap-surface p-4">
                  <p className="text-xs text-osap-muted">Hoy (UTC)</p>
                  <p className="mt-1 text-2xl font-bold text-osap-ink">
                    {fmt(visits.totals.today_unique)}{" "}
                    <span className="text-sm font-normal text-osap-muted">únicos</span>
                  </p>
                  <p className="mt-0.5 text-[11px] text-osap-muted">
                    {fmt(visits.totals.today_pageviews)} páginas vistas hoy
                  </p>
                </div>

                <div className="rounded-lg border border-osap-border bg-osap-surface p-4">
                  <p className="text-xs text-osap-muted">Por punto de entrada</p>
                  {visits.by_site.length === 0 ? (
                    <p className="mt-2 text-xs text-osap-muted">Sin datos todavía</p>
                  ) : (
                    <div className="mt-1.5 space-y-1">
                      {visits.by_site.map((row) => {
                        const pct = Math.round((row.pageviews / totalSitePv) * 100);
                        return (
                          <div key={row.site} className="flex items-center justify-between text-xs">
                            <span
                              className={`rounded px-1.5 py-0.5 text-[11px] font-semibold ${
                                SITE_BADGE[row.site] ?? SITE_BADGE.web
                              }`}
                            >
                              {SITE_LABELS[row.site] ?? row.site}
                            </span>
                            <span className="tabular-nums text-osap-ink">
                              <strong>{fmt(row.pageviews)}</strong>{" "}
                              <span className="text-osap-muted">({pct}%)</span>
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>

              {/* Evolución diaria */}
              <div className="rounded-lg border border-osap-border bg-osap-surface p-4">
                <div className="flex items-baseline justify-between">
                  <h2 className="text-sm font-semibold">Visitas por día</h2>
                  <span className="text-xs text-osap-muted">
                    {visits.period.from_day} → {visits.period.to_day}
                  </span>
                </div>
                <div className="mt-3 flex h-32 items-end gap-1 overflow-x-auto pb-1">
                  {visits.by_day.map((d) => {
                    const pct = Math.max(d.pageviews > 0 ? 6 : 2, Math.round((d.pageviews / maxDayPv) * 100));
                    return (
                      <div
                        key={d.day}
                        title={`${d.day}: ${d.pageviews} vistas · ${d.unique_visitors} únicos`}
                        className="group flex min-w-[6px] flex-1 flex-col items-center justify-end"
                        style={{ height: "100%" }}
                      >
                        <div
                          className={`w-full rounded-t transition-opacity group-hover:opacity-80 ${
                            d.pageviews > 0 ? "bg-osap-accent" : "bg-osap-border/50"
                          }`}
                          style={{ height: `${pct}%` }}
                        />
                      </div>
                    );
                  })}
                </div>
                <div className="mt-1 flex justify-between text-[10px] text-osap-muted">
                  <span>{visits.period.from_day}</span>
                  <span>Pasa el ratón por cada barra para ver el detalle diario</span>
                  <span>{visits.period.to_day}</span>
                </div>
              </div>

              {/* 4 tablas: Países, Orígenes, Páginas, Dispositivos/Idiomas */}
              <div className="grid gap-4 lg:grid-cols-2">
                {/* Países */}
                <div className="rounded-lg border border-osap-border bg-osap-surface p-4">
                  <h2 className="text-sm font-semibold">Desde qué país nos visitan</h2>
                  {visits.by_country.length === 0 ? (
                    <p className="mt-2 text-xs text-osap-muted">Sin visitas registradas aún.</p>
                  ) : (
                    <table className="mt-2 w-full text-xs">
                      <thead>
                        <tr className="text-left text-osap-muted">
                          <th className="py-1">País</th>
                          <th className="py-1 text-right">Únicos</th>
                          <th className="py-1 text-right">Vistas</th>
                        </tr>
                      </thead>
                      <tbody>
                        {visits.by_country.map((c) => (
                          <tr key={c.country} className="border-t border-osap-border/60">
                            <td className="py-1.5 font-medium">{countryLabel(c.country)}</td>
                            <td className="py-1.5 text-right tabular-nums">{fmt(c.unique_visitors)}</td>
                            <td className="py-1.5 text-right tabular-nums text-osap-muted">
                              {fmt(c.pageviews)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>

                {/* Orígenes / Referrers */}
                <div className="rounded-lg border border-osap-border bg-osap-surface p-4">
                  <h2 className="text-sm font-semibold">Desde dónde llegan (origen)</h2>
                  {visits.by_referrer.length === 0 ? (
                    <p className="mt-2 text-xs text-osap-muted">Sin visitas registradas aún.</p>
                  ) : (
                    <table className="mt-2 w-full text-xs">
                      <thead>
                        <tr className="text-left text-osap-muted">
                          <th className="py-1">Origen</th>
                          <th className="py-1 text-right">Únicos</th>
                          <th className="py-1 text-right">Vistas</th>
                        </tr>
                      </thead>
                      <tbody>
                        {visits.by_referrer.map((r) => (
                          <tr key={r.referrer} className="border-t border-osap-border/60">
                            <td className="py-1.5 font-medium">{referrerLabel(r.referrer)}</td>
                            <td className="py-1.5 text-right tabular-nums">{fmt(r.unique_visitors)}</td>
                            <td className="py-1.5 text-right tabular-nums text-osap-muted">
                              {fmt(r.pageviews)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>

                {/* Páginas más vistas */}
                <div className="rounded-lg border border-osap-border bg-osap-surface p-4">
                  <h2 className="text-sm font-semibold">Páginas más vistas</h2>
                  {visits.by_path.length === 0 ? (
                    <p className="mt-2 text-xs text-osap-muted">Sin visitas registradas aún.</p>
                  ) : (
                    <table className="mt-2 w-full text-xs">
                      <thead>
                        <tr className="text-left text-osap-muted">
                          <th className="py-1">Sitio / Ruta</th>
                          <th className="py-1 text-right">Únicos</th>
                          <th className="py-1 text-right">Vistas</th>
                        </tr>
                      </thead>
                      <tbody>
                        {visits.by_path.map((p) => (
                          <tr
                            key={`${p.site}:${p.path}`}
                            className="border-t border-osap-border/60"
                          >
                            <td className="max-w-[260px] truncate py-1.5" title={p.path}>
                              <span
                                className={`mr-1.5 rounded px-1 py-0.5 text-[10px] font-semibold ${
                                  SITE_BADGE[p.site] ?? SITE_BADGE.web
                                }`}
                              >
                                {p.site}
                              </span>
                              <span className="font-mono text-[11px]">{p.path}</span>
                            </td>
                            <td className="py-1.5 text-right tabular-nums">{fmt(p.unique_visitors)}</td>
                            <td className="py-1.5 text-right tabular-nums text-osap-muted">
                              {fmt(p.pageviews)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>

                {/* Dispositivos e idiomas */}
                <div className="space-y-4 rounded-lg border border-osap-border bg-osap-surface p-4">
                  <div>
                    <h2 className="text-sm font-semibold">Dispositivos</h2>
                    {visits.by_device.length === 0 ? (
                      <p className="mt-1 text-xs text-osap-muted">Sin datos.</p>
                    ) : (
                      <div className="mt-2 flex flex-wrap gap-2">
                        {visits.by_device.map((d) => (
                          <div
                            key={d.device}
                            className="rounded border border-osap-border bg-osap-bg px-3 py-1.5 text-xs"
                          >
                            <span className="text-osap-muted">
                              {DEVICE_LABELS[d.device] ?? d.device}:{" "}
                            </span>
                            <strong>{fmt(d.unique_visitors)}</strong>{" "}
                            <span className="text-osap-muted">({fmt(d.pageviews)} vistas)</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <div>
                    <h2 className="text-sm font-semibold">Idiomas del navegador</h2>
                    {visits.by_lang.length === 0 ? (
                      <p className="mt-1 text-xs text-osap-muted">Sin datos.</p>
                    ) : (
                      <div className="mt-2 flex flex-wrap gap-2">
                        {visits.by_lang.map((l) => (
                          <span
                            key={l.lang}
                            className="rounded-full border border-osap-border px-2.5 py-0.5 text-xs"
                          >
                            <strong className="uppercase">{l.lang}</strong> · {fmt(l.unique_visitors)}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {/* Últimas visitas en vivo */}
              <details className="rounded-lg border border-osap-border bg-osap-surface p-4" open>
                <summary className="cursor-pointer text-sm font-semibold">
                  Últimas visitas registradas ({visits.recent.length})
                </summary>
                {visits.recent.length === 0 ? (
                  <p className="mt-2 text-xs text-osap-muted">
                    Aún no hay visitas registradas en este periodo.
                  </p>
                ) : (
                  <div className="mt-2 overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="text-left text-osap-muted">
                          <th className="py-1">Hora</th>
                          <th className="py-1">Sitio</th>
                          <th className="py-1">País</th>
                          <th className="py-1">Origen</th>
                          <th className="py-1">Página</th>
                          <th className="py-1">Disp.</th>
                          <th className="py-1">Idioma</th>
                        </tr>
                      </thead>
                      <tbody>
                        {visits.recent.map((r, idx) => (
                          <tr key={`${r.created_at}-${idx}`} className="border-t border-osap-border/60">
                            <td className="whitespace-nowrap py-1 text-osap-muted">
                              {formatTime(r.created_at)}
                            </td>
                            <td className="py-1">
                              <span
                                className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                                  SITE_BADGE[r.site] ?? SITE_BADGE.web
                                }`}
                              >
                                {r.site}
                              </span>
                            </td>
                            <td className="py-1 font-medium">{r.country}</td>
                            <td className="py-1">{referrerLabel(r.referrer)}</td>
                            <td className="max-w-[240px] truncate py-1 font-mono text-[11px]" title={r.path}>
                              {r.path}
                            </td>
                            <td className="py-1 text-osap-muted">
                              {DEVICE_LABELS[r.device] ?? r.device}
                            </td>
                            <td className="py-1 uppercase text-osap-muted">{r.lang}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </details>
            </>
          )}
        </div>
      ) : (
        <div className="space-y-6">
          <div className="flex flex-wrap items-end gap-3">
            <label className="text-sm">
              Desde
              <input
                type="date"
                value={from}
                onChange={(e) => setFrom(e.target.value)}
                className="ml-2 rounded border border-osap-border bg-osap-surface px-2 py-1"
              />
            </label>
            <label className="text-sm">
              Hasta
              <input
                type="date"
                value={to}
                onChange={(e) => setTo(e.target.value)}
                className="ml-2 rounded border border-osap-border bg-osap-surface px-2 py-1"
              />
            </label>
            <button
              type="button"
              onClick={() => void loadFunnel(from, to)}
              disabled={funnelLoading}
              className="rounded border border-osap-border px-3 py-1.5 text-sm hover:bg-osap-bg"
            >
              {funnelLoading ? "Cargando…" : "Actualizar"}
            </button>
          </div>

          {funnelError && <p className="text-sm text-red-600">{funnelError}</p>}

          {funnel && (
            <div className="grid gap-6 lg:grid-cols-2">
              <div className="rounded-lg border border-osap-border bg-osap-surface p-4">
                <h2 className="text-sm font-medium text-osap-muted">Periodo</h2>
                <p className="mt-1 text-sm">
                  {funnel.period.from_day} → {funnel.period.to_day}
                </p>
              </div>

              <div className="rounded-lg border border-osap-border bg-osap-surface p-4">
                <h2 className="text-sm font-medium text-osap-muted">Conversiones</h2>
                <p className="mt-1 text-sm">Anónimo → usuario: {funnel.conversions.anon_to_user}</p>
                <p className="text-sm">Usuario → donor: {funnel.conversions.user_to_donor}</p>
              </div>

              <div className="rounded-lg border border-osap-border bg-osap-surface p-4 lg:col-span-2">
                <h2 className="text-sm font-medium text-osap-muted">Eventos por etapa</h2>
                <table className="mt-2 w-full text-sm">
                  <thead>
                    <tr className="text-left text-osap-muted">
                      <th>Evento</th>
                      <th>Eventos</th>
                      <th>Usuarios</th>
                    </tr>
                  </thead>
                  <tbody>
                    {EVENT_ROWS.map(({ key, label }) => (
                      <tr key={key as string} className="border-t border-osap-border">
                        <td className="py-1">{label}</td>
                        <td className="py-1">{funnel.events[key]}</td>
                        <td className="py-1">{funnel.users[key]}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="rounded-lg border border-osap-border bg-osap-surface p-4 lg:col-span-2">
                <h2 className="text-sm font-medium text-osap-muted">Descargas</h2>
                <p className="mt-1 text-sm">
                  Total: {funnel.downloads.total} · anónimas: {funnel.downloads.anonymous} ·
                  registradas: {funnel.downloads.registered}
                </p>
                {funnel.downloads.by_provider.length > 0 && (
                  <table className="mt-2 w-full text-sm">
                    <thead>
                      <tr className="text-left text-osap-muted">
                        <th>Proveedor</th>
                        <th>Descargas</th>
                      </tr>
                    </thead>
                    <tbody>
                      {funnel.downloads.by_provider.map((p) => (
                        <tr key={p.provider} className="border-t border-osap-border">
                          <td className="py-1">{p.provider}</td>
                          <td className="py-1">{p.total}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
