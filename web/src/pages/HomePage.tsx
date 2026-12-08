import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Button } from "../components/Button";
import { Card } from "../components/Card";
import { useI18n } from "../i18n/I18n";
import { searchAndGo } from "../state/navigation";
import { loadRecentSearches, type RecentSearch } from "../state/recentSearches";
import { usePopularWorks } from "../state/popularWorks";
import { useRecentWorks } from "../state/recentWorks";
import { chorusBaseUrl } from "../lib/chorus";
import { useSources } from "../state/repositorySources";

// La URL canónica conserva el id público `index-<n>`.
function appWorkPath(workId: string): string {
  const canonical = workId.startsWith("index-") ? workId : `index-${workId}`;
  return `/obras/${encodeURIComponent(canonical)}`;
}

function hint(query: string): string | null {
  const q = query.trim();
  if (/^(kv|k\.?|bwv|op\.?|hob\.?)\s?[0-9]/i.test(q)) return "Looks like a catalogue number — search as catalogue.";
  if (/mozart|bach|beethoven|byrd|poulenc/i.test(q)) return "Looks like a composer — you can also use Advanced search.";
  return null;
}

export function HomePage() {
  const { t } = useI18n();
  const navigate = useNavigate();
  const [query, setQuery] = useState("");
  const [advanced, setAdvanced] = useState(false);
  const [composer, setComposer] = useState("");
  const [title, setTitle] = useState("");
  const [catalogue, setCatalogue] = useState("");
  const { list, loadList } = useSources();
  const { list: recent, load: loadRecent } = useRecentWorks();
  const { list: popular, load: loadPopular } = usePopularWorks();
  const [recentSearches, setRecentSearches] = useState<RecentSearch[]>([]);

  useEffect(() => {
    void loadList();
    void loadRecent();
    void loadPopular();
    setRecentSearches(loadRecentSearches());
  }, [loadList, loadRecent, loadPopular]);

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    const payload = {
      query,
      limit: 30,
      composer: composer || null,
      title: title || null,
      catalogue: catalogue || null,
    };
    if (!query.trim() && !composer && !title && !catalogue) return;
    void searchAndGo(navigate, payload);
  };

  const wiredSources = (list.data ?? []).filter((s) => s.status === "Online").slice(0, 6);

  const curatingHint = (target: string, label: string) => (
    <div>
      <p className="text-sm text-osap-muted">{t("home.curating")}</p>
      <Link to={target} className="mt-2 inline-block text-sm font-medium text-osap-accent hover:underline">
        {label} →
      </Link>
    </div>
  );

  return (
    <div className="space-y-8">
      {/* Hero editorial de alto impacto */}
      <section className="osap-hero-band relative overflow-hidden rounded-2xl px-5 py-10 text-center shadow-lg sm:px-10 sm:py-12">
        {/* Pentagrama decorativo muy sutil en dorado */}
        <svg
          aria-hidden="true"
          viewBox="0 0 800 220"
          className="pointer-events-none absolute inset-0 h-full w-full opacity-[0.09]"
          preserveAspectRatio="none"
        >
          <g stroke="#e6c37a" strokeWidth="1.2" fill="none">
            <path d="M0 44 Q 200 24, 400 44 T 800 44" />
            <path d="M0 62 Q 200 42, 400 62 T 800 62" />
            <path d="M0 80 Q 200 60, 400 80 T 800 80" />
            <path d="M0 98 Q 200 78, 400 98 T 800 98" />
            <path d="M0 116 Q 200 96, 400 116 T 800 116" />
          </g>
        </svg>

        <div className="relative z-10 mx-auto max-w-2xl">
          <p className="inline-flex items-center gap-2 rounded-full border border-[#ffe29a]/50 bg-black/25 px-3.5 py-1 text-[11px] font-semibold uppercase tracking-[0.16em] text-[#ffe29a]">
            OpenMusicRepository · Catálogo abierto
          </p>
          <h1 className="mt-4 text-3xl leading-[1.12] text-white sm:text-5xl">
            {t("home.headline")}
          </h1>
          <p className="mx-auto mt-3.5 max-w-xl text-sm leading-relaxed text-[#f3eefc] sm:text-base">
            {t("home.subtitle")}
          </p>

          {/* Buscador protagonista elevado */}
          <form onSubmit={submit} className="mx-auto mt-7 max-w-xl">
            <div className="flex flex-col gap-2 rounded-xl bg-white p-1.5 shadow-xl sm:flex-row">
              <input
                aria-label="home-search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={t("home.searchPlaceholder")}
                className="flex-1 bg-transparent px-3.5 py-2.5 text-sm text-[#1a1a1d] outline-none placeholder:text-[#71717a]"
              />
              <Button type="submit" className="shrink-0 rounded-lg px-6 py-2.5 font-semibold">
                {t("search")}
              </Button>
            </div>
            {hint(query) ? (
              <p className="mt-2 text-left text-xs text-[#f3d89b]">{hint(query)}</p>
            ) : null}

            <div className="mt-3 flex flex-wrap items-center justify-center gap-x-5 gap-y-1.5 text-xs">
              <button
                type="button"
                onClick={() => setAdvanced((v) => !v)}
                className="font-semibold text-[#ffe29a] hover:underline"
              >
                {advanced ? t("home.advancedMinus") : t("home.advanced")}
              </button>
              <Link to="/obras" className="font-medium text-white hover:underline">
                Explorar obras →
              </Link>
              <Link to="/composers" className="font-medium text-white hover:underline">
                Explorar compositores →
              </Link>
            </div>

            {advanced ? (
              <div className="mt-3 grid grid-cols-1 gap-2 rounded-xl bg-white p-3.5 text-left text-[#1a1a1d] shadow-lg sm:grid-cols-3">
                <label className="flex flex-col text-xs font-medium text-[#52525b]">
                  {t("home.composer")}
                  <input aria-label="composer" value={composer} onChange={(e) => setComposer(e.target.value)} className="mt-1 rounded border border-[#e6e1d8] bg-white px-2.5 py-1.5 text-sm text-[#1a1a1d]" />
                </label>
                <label className="flex flex-col text-xs font-medium text-[#52525b]">
                  {t("home.title")}
                  <input aria-label="title" value={title} onChange={(e) => setTitle(e.target.value)} className="mt-1 rounded border border-[#e6e1d8] bg-white px-2.5 py-1.5 text-sm text-[#1a1a1d]" />
                </label>
                <label className="flex flex-col text-xs font-medium text-[#52525b]">
                  {t("home.catalogue")}
                  <input aria-label="catalogue" value={catalogue} onChange={(e) => setCatalogue(e.target.value)} className="mt-1 rounded border border-[#e6e1d8] bg-white px-2.5 py-1.5 text-sm text-[#1a1a1d]" />
                </label>
              </div>
            ) : null}
          </form>

          {/* Cifras de escala del repositorio */}
          <div className="mt-7 flex flex-wrap items-center justify-center gap-2.5 text-xs text-white">
            <span className="rounded-full border border-white/20 bg-black/25 px-3 py-1">
              <strong className="font-semibold text-[#ffe29a]">578.000+</strong> obras catalogadas
            </span>
            <span className="rounded-full border border-white/20 bg-black/25 px-3 py-1">
              <strong className="font-semibold text-[#ffe29a]">38.000+</strong> compositores
            </span>
            <span className="rounded-full border border-white/20 bg-black/25 px-3 py-1">
              Visor <strong className="font-semibold text-[#ffe29a]">MusicXML</strong> integrado
            </span>
          </div>
        </div>
      </section>

      {/* Qué encontrarás: 4 formatos con acento diferenciado */}
      <section className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
        {[
          {
            badge: "XML",
            title: "MusicXML",
            desc: t("home.formatMusicxml"),
            pill: "bg-[#f3eef9] text-[#5b2d90]",
            border: "hover:border-[#5b2d90]/40",
          },
          {
            badge: "PDF",
            title: "PDF",
            desc: t("home.formatPdf"),
            pill: "bg-[#edf6f3] text-[#0f7b6c]",
            border: "hover:border-[#0f7b6c]/40",
          },
          {
            badge: "MIDI",
            title: "MIDI",
            desc: t("home.formatMidi"),
            pill: "bg-[#fbf4e4] text-[#9a6f28]",
            border: "hover:border-[#b08d57]/50",
          },
          {
            badge: "OSAP",
            title: t("home.formatPaid"),
            desc: t("home.formatPaidDesc"),
            pill: "bg-[#eef2ff] text-[#3730a3]",
            border: "hover:border-[#3730a3]/40",
          },
        ].map((item) => (
          <div
            key={item.title}
            className={`rounded-xl border border-osap-border bg-osap-surface p-4 text-left shadow-card transition hover:-translate-y-0.5 ${item.border}`}
          >
            <span className={`inline-flex h-7 min-w-9 items-center justify-center rounded-md px-2 text-[11px] font-bold tracking-wider ${item.pill}`}>
              {item.badge}
            </span>
            <h3 className="mt-3 text-sm font-semibold text-osap-ink">{item.title}</h3>
            <p className="mt-1 text-xs leading-relaxed text-osap-muted">{item.desc}</p>
          </div>
        ))}
      </section>

      {/* Banner destacado de Chorus (en su identidad verde bosque editorial) */}
      <section className="osap-chorus-band flex flex-col items-start justify-between gap-4 rounded-2xl px-6 py-5 shadow-md sm:flex-row sm:items-center">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-[#bfead8]">
            Chorus · Espacio para coros y agrupaciones
          </p>
          <h2 className="mt-1 text-xl text-white sm:text-2xl">
            ¿Diriges un coro o agrupación musical?
          </h2>
          <p className="mt-1 text-sm text-[#e8f6f0]">
            Organiza ensayos, repertorio, particellas por cuerda y avisos en un solo lugar conectado con OSAP.
          </p>
        </div>
        <a
          href={`${chorusBaseUrl()}/alta.html`}
          target="_blank"
          rel="noopener noreferrer"
          className="shrink-0 rounded-lg bg-white px-4 py-2.5 text-sm font-semibold text-[#18362c] shadow transition hover:bg-[#f4f5f1]"
        >
          Solicitar alta en Chorus →
        </a>
      </section>

      {/* ¿Cómo funciona OSAP? */}
      <section className="rounded-2xl border border-osap-border bg-osap-bg/60 p-6">
        <h2 className="text-center text-2xl text-osap-ink">{t("home.whatIsTitle")}</h2>
        <p className="mx-auto mt-1.5 max-w-2xl text-center text-sm text-osap-muted">{t("home.notRepo")}</p>

        <div className="mt-6 grid gap-4 sm:grid-cols-3">
          <div className="rounded-xl border border-osap-border bg-osap-surface p-4 text-center shadow-card">
            <span className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-osap-accent text-xs font-bold text-white">1</span>
            <h3 className="mt-2.5 text-xs font-semibold uppercase tracking-wider text-osap-accent">{t("home.discover")}</h3>
            <p className="mt-1 text-sm text-osap-muted">{t("home.discoverDesc")}</p>
          </div>
          <div className="rounded-xl border border-osap-border bg-osap-surface p-4 text-center shadow-card">
            <span className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-osap-accent text-xs font-bold text-white">2</span>
            <h3 className="mt-2.5 text-xs font-semibold uppercase tracking-wider text-osap-accent">{t("home.understand")}</h3>
            <p className="mt-1 text-sm text-osap-muted">{t("home.understandDesc")}</p>
          </div>
          <div className="rounded-xl border border-osap-border bg-osap-surface p-4 text-center shadow-card">
            <span className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-osap-accent text-xs font-bold text-white">3</span>
            <h3 className="mt-2.5 text-xs font-semibold uppercase tracking-wider text-osap-accent">{t("home.access")}</h3>
            <p className="mt-1 text-sm text-osap-muted">{t("home.accessDesc")}</p>
          </div>
        </div>

        <div className="mt-4 text-center">
          <Link to="/about/how-it-works" className="text-sm font-medium text-osap-accent hover:underline">
            {t("home.howItWorks")}
          </Link>
        </div>
      </section>

      {/* Explorar */}
      <div className="grid gap-4 sm:grid-cols-2">
        <Card title={t("home.recent")}>
          {recentSearches.length === 0 ? (
            <p className="text-sm text-osap-muted">{t("home.recentEmpty")}</p>
          ) : (
            <ul className="space-y-1">
              {recentSearches.map((row) => (
                <li key={`${row.label}-${row.at}`}>
                  <button
                    type="button"
                    onClick={() => void searchAndGo(navigate, row.request)}
                    className="text-left text-sm text-osap-accent hover:underline"
                  >
                    {row.label}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card title={t("home.mostAccessed")}>
          {(popular.data?.items ?? []).length === 0 ? (
            <p className="text-sm text-osap-muted">{t("home.mostAccessedEmpty")}</p>
          ) : (
            <ul className="space-y-1">
              {(popular.data?.items ?? []).map((work) => (
                <li key={work.work_id} className="text-sm">
                  <Link to={appWorkPath(work.work_id)} className="text-osap-accent hover:underline">
                    {work.title}
                  </Link>
                  {work.composer ? <span className="text-osap-muted"> — {work.composer}</span> : null}
                </li>
              ))}
              {popular.data?.basis === "downloads" ? (
                <li className="pt-1 text-xs text-osap-muted">
                  {t("home.mostAccessedBasisDownloads")}
                </li>
              ) : null}
            </ul>
          )}
        </Card>
        <Card title={t("home.recentlyAdded")}>
          {(recent.data ?? []).length === 0 ? (
            <p className="text-sm text-osap-muted">{t("home.recentlyAddedEmpty")}</p>
          ) : (
            <ul className="space-y-1">
              {(recent.data ?? []).map((work) => (
                <li key={work.work_id} className="text-sm">
                  <Link to={appWorkPath(work.work_id)} className="text-osap-accent hover:underline">
                    {work.title}
                  </Link>
                  {work.composer ? <span className="text-osap-muted"> — {work.composer}</span> : null}
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card title={t("home.sourcesAvailable")}>
          {wiredSources.length === 0 ? (
            curatingHint("/catalog", t("nav.sources"))
          ) : (
            <ul className="space-y-1">
              {wiredSources.map((s) => (
                <li key={s.source_id} className="flex items-center gap-2 text-sm">
                  <span className="text-green-600">✓</span>
                  <span className="truncate">{s.name}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </div>
  );
}

