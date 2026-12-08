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
      {/* Hero */}
      <section className="py-6 text-center sm:py-10">
        <h1 className="mx-auto max-w-2xl text-3xl leading-[1.15] text-osap-ink sm:text-4xl">
          {t("home.headline")}
        </h1>
        <p className="mx-auto mt-3 max-w-xl text-sm leading-relaxed text-osap-muted sm:text-base">
          {t("home.subtitle")}
        </p>

        {/* Buscador principal arriba del pliegue */}
        <form onSubmit={submit} className="mx-auto mt-6 max-w-xl">
          <div className="flex flex-col gap-2 rounded-xl border border-osap-border bg-osap-surface p-1.5 shadow-card focus-within:border-osap-accent sm:flex-row">
            <input
              aria-label="home-search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t("home.searchPlaceholder")}
              className="flex-1 bg-transparent px-3 py-2 text-sm text-osap-ink outline-none placeholder:text-osap-muted/70"
            />
            <Button type="submit" className="shrink-0 rounded-lg px-5">
              {t("search")}
            </Button>
          </div>
          {hint(query) ? <p className="mt-1.5 text-left text-xs text-osap-muted">{hint(query)}</p> : null}

          <div className="mt-2.5 flex flex-wrap items-center justify-center gap-x-5 gap-y-1 text-xs">
            <button
              type="button"
              onClick={() => setAdvanced((v) => !v)}
              className="font-medium text-osap-accent hover:underline"
            >
              {advanced ? t("home.advancedMinus") : t("home.advanced")}
            </button>
            <Link to="/obras" className="text-osap-muted hover:text-osap-accent hover:underline">
              Explorar obras →
            </Link>
            <Link to="/composers" className="text-osap-muted hover:text-osap-accent hover:underline">
              Explorar compositores →
            </Link>
          </div>

          {advanced ? (
            <div className="mt-3 grid grid-cols-1 gap-2 rounded-xl border border-osap-border bg-osap-surface p-3 text-left sm:grid-cols-3">
              <label className="flex flex-col text-xs font-medium text-osap-muted">
                {t("home.composer")}
                <input aria-label="composer" value={composer} onChange={(e) => setComposer(e.target.value)} className="mt-1 rounded border border-osap-border bg-osap-surface px-2 py-1.5 text-sm text-osap-ink" />
              </label>
              <label className="flex flex-col text-xs font-medium text-osap-muted">
                {t("home.title")}
                <input aria-label="title" value={title} onChange={(e) => setTitle(e.target.value)} className="mt-1 rounded border border-osap-border bg-osap-surface px-2 py-1.5 text-sm text-osap-ink" />
              </label>
              <label className="flex flex-col text-xs font-medium text-osap-muted">
                {t("home.catalogue")}
                <input aria-label="catalogue" value={catalogue} onChange={(e) => setCatalogue(e.target.value)} className="mt-1 rounded border border-osap-border bg-osap-surface px-2 py-1.5 text-sm text-osap-ink" />
              </label>
            </div>
          ) : null}
        </form>

        {/* Qué encontrarás */}
        <div className="mx-auto mt-8 grid max-w-3xl gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {[
            { badge: "XML", title: "MusicXML", desc: t("home.formatMusicxml") },
            { badge: "PDF", title: "PDF", desc: t("home.formatPdf") },
            { badge: "MID", title: "MIDI", desc: t("home.formatMidi") },
            { badge: "OSAP", title: t("home.formatPaid"), desc: t("home.formatPaidDesc") },
          ].map((item) => (
            <div
              key={item.title}
              className="rounded-xl border border-osap-border bg-osap-surface p-4 text-left shadow-card transition hover:-translate-y-0.5 hover:border-osap-border-strong"
            >
              <span className="inline-flex h-7 min-w-8 items-center justify-center rounded-md bg-osap-accent-soft px-2 text-[11px] font-bold tracking-wider text-osap-accent">
                {item.badge}
              </span>
              <h3 className="mt-2.5 text-sm font-semibold text-osap-ink">{item.title}</h3>
              <p className="mt-1 text-xs leading-relaxed text-osap-muted">{item.desc}</p>
            </div>
          ))}
        </div>

        <p className="mt-6 text-sm text-osap-muted">
          ¿Tienes un grupo o entidad?{" "}
          <a
            href={`${chorusBaseUrl()}/alta.html`}
            target="_blank"
            rel="noopener noreferrer"
            className="font-medium text-osap-accent hover:underline"
          >
            Solicita el alta en Chorus →
          </a>
        </p>
      </section>

      {/* ¿Cómo funciona OSAP? */}
      <section className="rounded-xl border border-osap-border bg-osap-surface p-6 shadow-card">
        <h2 className="text-center text-xl text-osap-ink">{t("home.whatIsTitle")}</h2>
        <p className="mx-auto mt-1 max-w-2xl text-center text-sm text-osap-muted">{t("home.notRepo")}</p>

        <div className="mt-5 grid gap-4 sm:grid-cols-3">
          <div className="text-center">
            <span className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-osap-accent-soft text-xs font-bold text-osap-accent">1</span>
            <h3 className="mt-2 text-xs font-semibold uppercase tracking-wider text-osap-accent">{t("home.discover")}</h3>
            <p className="mt-1 text-sm text-osap-muted">{t("home.discoverDesc")}</p>
          </div>
          <div className="text-center">
            <span className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-osap-accent-soft text-xs font-bold text-osap-accent">2</span>
            <h3 className="mt-2 text-xs font-semibold uppercase tracking-wider text-osap-accent">{t("home.understand")}</h3>
            <p className="mt-1 text-sm text-osap-muted">{t("home.understandDesc")}</p>
          </div>
          <div className="text-center">
            <span className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-osap-accent-soft text-xs font-bold text-osap-accent">3</span>
            <h3 className="mt-2 text-xs font-semibold uppercase tracking-wider text-osap-accent">{t("home.access")}</h3>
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

