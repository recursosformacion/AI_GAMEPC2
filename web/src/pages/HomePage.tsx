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
import { formatComposersCount, formatWorksCount, useCatalogStats } from "../state/catalogStats";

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
  const catalogStats = useCatalogStats((s) => s.data);
  const loadCatalogStats = useCatalogStats((s) => s.load);
  const [recentSearches, setRecentSearches] = useState<RecentSearch[]>([]);

  useEffect(() => {
    void loadList();
    void loadRecent();
    void loadPopular();
    void loadCatalogStats();
    setRecentSearches(loadRecentSearches());
  }, [loadList, loadRecent, loadPopular, loadCatalogStats]);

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

  const wiredSources = (list.data ?? []).filter((s) => s.status === "Online");

  return (
    <div className="space-y-8">
      {/* Hero editorial de alto impacto: clave de sol a la izquierda + instrumentos difuminados a la derecha */}
      <section className="osap-hero-band relative overflow-hidden rounded-2xl px-4 py-8 text-center shadow-lg sm:px-10 sm:py-12">
        {/* Pentagrama dorado + clave de sol izquierda + instrumentos difuminados derecha */}
        <svg
          aria-hidden="true"
          viewBox="0 0 960 300"
          className="pointer-events-none absolute inset-0 h-full w-full"
          preserveAspectRatio="xMidYMid slice"
        >
          <defs>
            <filter id="osap-hero-blur" x="-15%" y="-15%" width="130%" height="130%">
              <feGaussianBlur stdDeviation="2.2" />
            </filter>
          </defs>

          {/* Pentagrama ondulado sutil */}
          <g stroke="#f0cc7c" strokeWidth="1.2" fill="none" opacity="0.16">
            <path d="M0 108 Q 240 84, 480 112 T 960 104" />
            <path d="M0 126 Q 240 102, 480 130 T 960 122" />
            <path d="M0 144 Q 240 120, 480 148 T 960 140" />
            <path d="M0 162 Q 240 138, 480 166 T 960 158" />
            <path d="M0 180 Q 240 156, 480 184 T 960 176" />
          </g>

          {/* Clave de sol estilizada a la izquierda */}
          <g transform="translate(36, 22)" stroke="#f3d488" fill="none" opacity="0.28" strokeLinecap="round" strokeLinejoin="round">
            <path
              strokeWidth="4.2"
              d="M66 226 C52 246, 24 238, 28 214 C32 194, 58 196, 56 214 C54 224, 42 222, 42 214"
            />
            <path
              strokeWidth="4.5"
              d="M66 226 L88 46 C91 20, 74 10, 62 24 C48 40, 56 76, 84 96 C116 118, 126 154, 104 182 C84 206, 42 204, 30 176 C18 148, 34 114, 68 106 C94 100, 114 118, 108 142 C102 162, 78 168, 66 154 C56 142, 62 124, 78 124"
            />
          </g>

          {/* Instrumentos difuminados a la derecha (silueta de violín/chelo + arpa/trompa) */}
          <g filter="url(#osap-hero-blur)" opacity="0.22" stroke="#f3d488" fill="none" strokeLinecap="round" strokeLinejoin="round">
            {/* Silueta de violín/violonchelo inclinada */}
            <g transform="translate(765, 22) rotate(14)">
              <path
                strokeWidth="3.2"
                fill="#f3d488"
                fillOpacity="0.14"
                d="M52 72 C24 72, 16 106, 32 126 C20 138, 14 166, 28 192 C40 214, 72 214, 84 192 C98 166, 92 138, 80 126 C96 106, 88 72, 60 72 Z"
              />
              <path strokeWidth="4" d="M56 72 L56 18" />
              <circle cx="56" cy="14" r="5" fill="#f3d488" />
              {/* Efes y puente */}
              <path strokeWidth="2.2" d="M40 134 C36 146, 42 154, 38 164 M72 134 C76 146, 70 154, 74 164" />
              <path strokeWidth="2.5" d="M46 152 L66 152" />
              {/* Arco cruzado */}
              <path strokeWidth="2" d="M10 198 L104 54" opacity="0.7" />
            </g>

            {/* Silueta difuminada de arpa clásica al fondo */}
            <g transform="translate(845, 92) rotate(-8)" opacity="0.75">
              <path
                strokeWidth="2.8"
                d="M18 150 L24 22 C44 10, 74 28, 82 54 C90 80, 62 118, 22 150 Z"
              />
              <path strokeWidth="1.4" d="M34 26 L28 136 M46 32 L38 124 M58 42 L48 112 M68 54 L58 98" />
            </g>
          </g>
        </svg>

        <div className="relative z-10 mx-auto max-w-2xl">
          <p className="inline-flex items-center gap-2 rounded-full border border-[#ffe29a]/50 bg-black/25 px-3.5 py-1 text-[11px] font-semibold uppercase tracking-[0.16em] text-[#ffe29a]">
            OpenMusicRepository · Catálogo abierto
          </p>
          <h1 className="mt-4 text-[1.7rem] leading-[1.15] text-white sm:text-5xl">
            {t("home.headline")}
          </h1>
          <p className="mx-auto mt-3.5 max-w-xl text-sm leading-relaxed text-[#f3eefc] sm:text-base">
            {t("home.subtitle")}
          </p>

          {/* Buscador protagonista elevado */}
          <form onSubmit={submit} className="mx-auto mt-6 max-w-xl sm:mt-7">
            <div className="flex flex-col gap-2 rounded-2xl bg-white p-2 shadow-xl sm:flex-row sm:rounded-full sm:p-1.5">
              <input
                aria-label="home-search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={t("home.searchPlaceholder")}
                className="min-w-0 flex-1 bg-transparent px-3 py-2 text-sm text-[#1a1a1d] outline-none placeholder:text-[#71717a] sm:px-4"
              />
              <Button type="submit" className="w-full shrink-0 rounded-xl px-6 py-2 font-semibold sm:w-auto sm:rounded-full">
                {t("search")}
              </Button>
            </div>
            {hint(query) ? (
              <p className="mt-2 text-left text-xs text-[#ffe29a]">{hint(query)}</p>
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
            <span className="rounded-full border border-[#ffe29a]/40 bg-black/25 px-3.5 py-1">
              <strong className="font-semibold text-[#ffe29a]">{formatWorksCount(catalogStats)}</strong> obras catalogadas
            </span>
            <span className="rounded-full border border-[#ffe29a]/40 bg-black/25 px-3.5 py-1">
              <strong className="font-semibold text-[#ffe29a]">{formatComposersCount(catalogStats)}</strong> compositores
            </span>
            <span className="rounded-full border border-[#ffe29a]/40 bg-black/25 px-3.5 py-1">
              Visor <strong className="font-semibold text-[#ffe29a]">MusicXML</strong> integrado
            </span>
          </div>
        </div>
      </section>

      {/* Qué encontrarás: 4 formatos con iconos SVG lineales limpios */}
      <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {[
          {
            title: "MusicXML",
            desc: t("home.formatMusicxml"),
            icon: (
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" className="h-6 w-6">
                <path d="M3 7h18M3 12h18M3 17h18" />
                <circle cx="10" cy="14" r="2.2" />
                <path d="M12.2 14V5l5-1.5v8" />
              </svg>
            ),
          },
          {
            title: "PDF",
            desc: t("home.formatPdf"),
            icon: (
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" className="h-6 w-6">
                <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                <path d="M14 2v6h6M8 13h8M8 17h5" />
              </svg>
            ),
          },
          {
            title: "MIDI",
            desc: t("home.formatMidi"),
            icon: (
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" className="h-6 w-6">
                <rect x="3" y="3" width="18" height="18" rx="3" />
                <circle cx="10" cy="15" r="1.8" />
                <path d="M11.8 15V8.5l4.2-1.2V13" />
              </svg>
            ),
          },
          {
            title: t("home.formatPaid"),
            desc: t("home.formatPaidDesc"),
            icon: (
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" className="h-6 w-6">
                <ellipse cx="12" cy="7" rx="7" ry="3" />
                <path d="M5 7v5c0 1.7 3.1 3 7 3s7-1.3 7-3V7" />
                <path d="M5 12v5c0 1.7 3.1 3 7 3s7-1.3 7-3v-5" />
              </svg>
            ),
          },
        ].map((item) => (
          <div
            key={item.title}
            className="rounded-2xl border border-osap-border bg-osap-surface p-5 text-center shadow-card transition hover:-translate-y-0.5 hover:border-osap-accent/40"
          >
            <span className="mx-auto inline-flex h-11 w-11 items-center justify-center rounded-xl bg-osap-accent-soft text-osap-accent">
              {item.icon}
            </span>
            <h3 className="mt-3 font-display text-lg text-osap-ink">{item.title}</h3>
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
          className="w-full shrink-0 rounded-lg bg-white px-4 py-2.5 text-center text-sm font-semibold text-[#18362c] shadow transition hover:bg-[#f4f5f1] sm:w-auto"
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
        {recentSearches.length > 0 ? (
          <Card title={t("home.recent")}>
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
          </Card>
        ) : (
          <Card title={t("nav.catalog")}>
            <ul className="grid grid-cols-2 gap-x-3 gap-y-1.5 text-sm">
              <li><Link to="/obras" className="text-osap-accent hover:underline">{t("nav.works")} →</Link></li>
              <li><Link to="/composers" className="text-osap-accent hover:underline">{t("nav.composers")} →</Link></li>
              <li><Link to="/epochs" className="text-osap-accent hover:underline">{t("nav.epochs")} →</Link></li>
              <li><Link to="/genres" className="text-osap-accent hover:underline">{t("nav.genres")} →</Link></li>
              <li><Link to="/instruments" className="text-osap-accent hover:underline">{t("nav.instruments")} →</Link></li>
              <li><Link to="/ensembles" className="text-osap-accent hover:underline">{t("nav.ensembles")} →</Link></li>
            </ul>
          </Card>
        )}
        <Card title={t("home.mostAccessed")}>
          {(popular.data?.items ?? []).length === 0 ? (
            <ul className="space-y-1 text-sm">
              <li><Link to="/obras?q=Ave+Verum" className="text-osap-accent hover:underline">Ave Verum Corpus</Link><span className="text-osap-muted"> — W. A. Mozart</span></li>
              <li><Link to="/obras?q=Requiem" className="text-osap-accent hover:underline">Requiem</Link><span className="text-osap-muted"> — W. A. Mozart / G. Fauré</span></li>
              <li><Link to="/obras?q=Messiah" className="text-osap-accent hover:underline">Messiah (El Mesías)</Link><span className="text-osap-muted"> — G. F. Händel</span></li>
              <li><Link to="/obras?q=Cantique+de+Jean+Racine" className="text-osap-accent hover:underline">Cantique de Jean Racine</Link><span className="text-osap-muted"> — G. Fauré</span></li>
              <li><Link to="/obras?q=Locus+Iste" className="text-osap-accent hover:underline">Locus Iste</Link><span className="text-osap-muted"> — A. Bruckner</span></li>
            </ul>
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
            <div className="space-y-2 text-sm">
              <ul className="space-y-1">
                <li><Link to="/composers?q=Bach" className="text-osap-accent hover:underline">Johann Sebastian Bach</Link></li>
                <li><Link to="/composers?q=Mozart" className="text-osap-accent hover:underline">Wolfgang Amadeus Mozart</Link></li>
                <li><Link to="/composers?q=Beethoven" className="text-osap-accent hover:underline">Ludwig van Beethoven</Link></li>
                <li><Link to="/composers?q=Vivaldi" className="text-osap-accent hover:underline">Antonio Vivaldi</Link></li>
              </ul>
              <Link to="/composers" className="inline-block text-xs font-medium text-osap-accent hover:underline">
                {t("nav.composers")} →
              </Link>
            </div>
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
            <div className="space-y-2">
              <ul className="grid grid-cols-2 gap-x-3 gap-y-1 text-sm">
                {["IMSLP", "CPDL", "Mutopia Project", "PDMX", "OpenScore", "RISM"].map((name) => (
                  <li key={name} className="flex items-center gap-1.5">
                    <span className="text-green-600">✓</span>
                    <span className="truncate">{name}</span>
                  </li>
                ))}
              </ul>
              <Link to="/sources" className="inline-block text-xs font-medium text-osap-accent hover:underline">
                {t("nav.sources")} →
              </Link>
            </div>
          ) : (
            <div className="space-y-2">
              <ul className="grid grid-cols-1 gap-x-3 gap-y-1 sm:grid-cols-2">
                {wiredSources.map((s) => (
                  <li key={s.source_id} className="flex items-center gap-1.5 text-sm">
                    <span className="text-green-600">✓</span>
                    <span className="truncate">{s.name}</span>
                  </li>
                ))}
              </ul>
              <Link to="/sources" className="inline-block text-xs font-medium text-osap-accent hover:underline">
                {t("nav.sources")} →
              </Link>
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}

