import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Envelope } from "../components/Envelope";
import { AdSlot } from "../components/AdSlot";
import { WorksListModule, groupWorks } from "../components/WorksListModule";
import { useI18n } from "../i18n/I18n";
import type { TKey } from "../i18n/translations";
import { useAuth } from "../state/auth";
import { useGenres, useInstruments } from "../state/classification";
import { useComposers } from "../state/composers";
import { useEpochs } from "../state/epochs";
import { useSearches } from "../state/searches";

const LIMIT = 30;

const REVIEW_OPTIONS: { value: string; key: TKey }[] = [
  { value: "correct", key: "composers.reviewCorrect" },
  { value: "incorrect", key: "composers.reviewIncorrect" },
  { value: "reviewed", key: "composers.reviewReviewed" },
  { value: "not_reviewed", key: "composers.reviewNotReviewed" },
];

// Monograma: iniciales del nombre (primera y última palabra).
function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const first = parts[0]?.[0] ?? "";
  const last = parts.length > 1 ? (parts[parts.length - 1]?.[0] ?? "") : "";
  return (first + last).toUpperCase();
}

// "1685–1750" a partir de los años disponibles (puede faltar alguno).
function lifespan(birth?: string | null, death?: string | null): string {
  const b = (birth ?? "").trim();
  const d = (death ?? "").trim();
  if (b && d) return `${b}–${d}`;
  if (b) return `${b}–`;
  if (d) return `–${d}`;
  return "";
}

export function ComposersPage() {
  const { t } = useI18n();
  const { list, loading, error, q, setQuery, fetchList, review, setReview } = useComposers();
  const isAdmin = useAuth((s) => s.isAdmin());
  const epochs = useEpochs((s) => s.data);
  const loadEpochs = useEpochs((s) => s.list);
  const genres = useGenres();
  const instruments = useInstruments();
  const [input, setInput] = useState(q);
  const [epoch, setEpoch] = useState("");
  const [genre, setGenre] = useState("");
  const [instrument, setInstrument] = useState("");
  const [offset, setOffset] = useState(0);
  const [openWorks, setOpenWorks] = useState<string | null>(null);
  const hasSearch = Boolean(q.trim() || epoch || genre || instrument);

  useEffect(() => {
    void loadEpochs();
    void genres.list();
    void instruments.list();
  }, [loadEpochs, genres.list, instruments.list]);

  // La página es de búsqueda: sin término ni filtros no se carga el listado completo.
  useEffect(() => {
    if (!hasSearch) return;
    void fetchList(q, LIMIT, offset, review, "visible", {
      epoch: epoch || undefined,
      genre: genre || undefined,
      instrument: instrument || undefined,
    });
  }, [fetchList, q, offset, review, epoch, genre, instrument, hasSearch]);

  const search = () => {
    setOffset(0);
    setQuery(input.trim());
  };

  const onReviewChange = (value: string) => {
    setOffset(0);
    setReview(value || null);
  };

  const toggleWorks = (personId: string) => {
    // Cierra si ya está abierto; si no, abre (la búsqueda la lanza ComposerWorksInline).
    setOpenWorks((current) => (current === personId ? null : personId));
  };

  const epochOptions = (epochs ?? []).filter((item) => (item.works_count ?? 1) > 0);
  const genreOptions = (genres.data ?? []).filter((item) => (item.works_count ?? 1) > 0);
  const instrumentOptions = [...(instruments.data ?? [])]
    .filter((item) => (item.works_count ?? 1) > 0)
    .sort(
      (a, b) =>
        (b.works_count ?? 0) - (a.works_count ?? 0) ||
        a.name_es.localeCompare(b.name_es),
    );

  return (
    <div className="space-y-6">
      <header className="border-b border-osap-border pb-5">
        <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-osap-accent">
          {t("composers.indexLabel")}
        </p>
        <h1 className="mt-2 text-3xl font-semibold text-osap-ink">{t("composers.title")}</h1>
        <p className="mt-2 max-w-2xl text-sm text-osap-muted">{t("composers.subtitle")}</p>
      </header>

      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <div className="flex flex-1 gap-2">
          <input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && search()}
            placeholder="Nombre o patrón: Bach*, *mozart*, J?hn…"
            className="w-full rounded-md border border-osap-border bg-osap-surface px-3 py-2 text-sm"
          />
          <button onClick={search} className="rounded-md bg-osap-accent px-4 py-2 text-sm text-white">
            {t("search")}
          </button>
        </div>
        {isAdmin && (
          <div className="flex items-center gap-2 text-sm">
            <label htmlFor="review-filter" className="text-xs text-osap-muted">
              {t("composers.reviewFilter")}:
            </label>
            <select
              id="review-filter"
              value={review ?? ""}
              onChange={(e) => onReviewChange(e.target.value)}
              className="rounded-md border border-osap-border bg-osap-surface px-2 py-2 text-sm"
            >
              <option value="">{t("composers.reviewAll")}</option>
              {REVIEW_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>
                  {t(o.key)}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>

      <div className="grid gap-2 sm:grid-cols-3">
        <label className="flex flex-col gap-1 text-xs text-osap-muted">
          Época
          <select
            aria-label="Época"
            value={epoch}
            onChange={(e) => {
              setOffset(0);
              setEpoch(e.target.value);
            }}
            className="rounded border border-osap-border bg-osap-surface px-2 py-2 text-sm text-osap-ink"
          >
            <option value="">Todas</option>
            {epochOptions.map((item) => (
              <option key={item.id} value={String(item.id)}>
                {item.title}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-xs text-osap-muted">
          Género
          <select
            aria-label="Género"
            value={genre}
            onChange={(e) => {
              setOffset(0);
              setGenre(e.target.value);
            }}
            className="rounded border border-osap-border bg-osap-surface px-2 py-2 text-sm text-osap-ink"
          >
            <option value="">Todos</option>
            {genreOptions.map((item) => (
              <option key={item.id} value={String(item.id)}>
                {item.name}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-xs text-osap-muted">
          Instrumento
          <select
            aria-label="Instrumento"
            value={instrument}
            onChange={(e) => {
              setOffset(0);
              setInstrument(e.target.value);
            }}
            className="rounded border border-osap-border bg-osap-surface px-2 py-2 text-sm text-osap-ink"
          >
            <option value="">Todos</option>
            {instrumentOptions.map((item) => (
              <option key={item.id} value={String(item.id)}>
                {item.name_es}
              </option>
            ))}
          </select>
        </label>
      </div>

      <p className="text-xs text-osap-muted">
        Comodines: <code>*</code> cualquier texto y <code>?</code> un carácter. Sin
        comodines se busca en cualquier parte del nombre. Puedes dejar el nombre vacío y
        usar solo los filtros; <code>*</code> muestra todo.
      </p>
      <p className="text-xs text-osap-muted">
        Los filtros se aplican sobre una misma obra. La base de datos todavía tiene obras
        sin época, género o instrumento, así que pueden faltar resultados.
      </p>

      {!hasSearch ? (
        <div className="rounded border border-osap-border bg-osap-surface p-5">
          <h2 className="font-display text-lg font-semibold text-osap-ink">
            Busca por nombre o combina los filtros
          </h2>
          <p className="mt-1 max-w-2xl text-sm text-osap-muted">
            Puedes buscar solo por época, solo por instrumento o combinar ambos con el
            nombre. Los autores sin obras todavía no aparecen en el listado general, pero
            sí en la búsqueda por nombre.
          </p>
        </div>
      ) : (
        <>
      <Envelope loading={loading} error={error} data={list} emptyMessage={t("states.empty")}>
        {(data) => (
          <>
            <ul className="divide-y divide-osap-border overflow-hidden rounded-card border border-osap-border bg-osap-surface shadow-card">
              {data.items.map((c) => {
                const meta = [
                  c.biography_nationality,
                  lifespan(c.birth_year, c.death_year),
                  (c.roles ?? []).join(" · "),
                ]
                  .filter(Boolean)
                  .join(" · ");
                return (
                <li key={c.id} className="px-4 py-3">
                  <div className="flex items-center gap-4">
                    <span
                      aria-hidden="true"
                      translate="no"
                      className="notranslate grid h-11 w-11 shrink-0 place-items-center rounded-full bg-osap-accent-soft font-display text-sm font-semibold text-osap-accent"
                    >
                      {initials(c.name)}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <Link
                          to={`/composers/${encodeURIComponent(c.id)}`}
                          className="truncate font-display text-lg font-semibold tracking-tight text-osap-ink transition-colors hover:text-osap-accent"
                        >
                          {c.name}
                        </Link>
                      </div>
                      {meta ? <p className="mt-0.5 text-xs text-osap-muted">{meta}</p> : null}
                      {c.biography_summary ? (
                        <p className="mt-1 text-xs leading-relaxed text-osap-muted">
                          {c.biography_summary.length > 220
                            ? `${c.biography_summary.slice(0, 220)}…`
                            : c.biography_summary}
                        </p>
                      ) : null}
                    </div>
                    <span className="shrink-0 text-xs text-osap-muted">
                      {c.works_count} {t("composers.works")}
                    </span>
                    <IconButton
                      title={t("composers.viewWorks")}
                      active={openWorks === c.id}
                      onClick={() => toggleWorks(c.id)}
                      path="M5 3h14v18l-7-4-7 4z"
                    />
                    <Link
                      to={`/composers/${encodeURIComponent(c.id)}`}
                      title={t("composers.viewDetail")}
                      className="rounded p-1 text-osap-muted transition-colors hover:text-osap-accent"
                    >
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                        <path d="m9 6 6 6-6 6" />
                      </svg>
                    </Link>
                  </div>
                  {openWorks === c.id ? <ComposerWorksInline composerName={c.name} /> : null}
                </li>
                );
              })}
            </ul>
            <div className="flex items-center justify-between pt-3 text-sm">
              <button
                disabled={offset === 0}
                onClick={() => setOffset((o) => Math.max(0, o - LIMIT))}
                className="rounded-md px-3 py-1 disabled:opacity-40"
              >
                {t("pagination.previous")}
              </button>
              <span className="text-xs text-osap-muted">{t("composers.total")}: {data.total}</span>
              <button
                disabled={offset + LIMIT >= data.total}
                onClick={() => setOffset((o) => o + LIMIT)}
                className="rounded-md px-3 py-1 disabled:opacity-40"
              >
                {t("pagination.next")}
              </button>
            </div>
          </>
        )}
      </Envelope>
      {list && !loading && list.items.length === 0 ? (
        <div className="rounded border border-osap-border bg-osap-surface p-5">
          <h2 className="font-display text-lg font-semibold text-osap-ink">
            Sin resultados
          </h2>
          <p className="mt-1 text-sm text-osap-muted">
            Prueba con otro nombre, sin tildes, o quita alguno de los filtros.
          </p>
        </div>
      ) : null}
        </>
      )}
      <AdSlot placement="content_inline" pageType="search_results" fallbackPlacement="composers" minHeight={220} />
    </div>
  );
}

function IconButton({ title, onClick, path, active = false }: { title: string; onClick: () => void; path: string; active?: boolean }) {
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      onClick={onClick}
      className={`rounded p-1 transition-colors ${
        active ? "bg-osap-accent-soft text-osap-accent" : "text-osap-muted hover:bg-osap-accent-soft hover:text-osap-accent"
      }`}
    >
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
        <path d={path} />
      </svg>
    </button>
  );
}

function ComposerWorksInline({ composerName }: { composerName: string }) {
  const { t } = useI18n();
  const data = useSearches((s) => s.data);
  const loading = useSearches((s) => s.loading);
  const polling = useSearches((s) => s.polling);
  const lastRequest = useSearches((s) => s.lastRequest);

  // Lanza la búsqueda por el MÉTODO NORMAL (POST /searches + polling): igual que el
  // Estudio, pero restringida al ÍNDICE local (rápido, determinista y sin depender de
  // proveedores en vivo): incluye OMR/IMSLP/Mutopia/MusicBrainz ya indexados.
  useEffect(() => {
    void useSearches
      .getState()
      .create({ query: "", composer: composerName, limit: 100, providers: ["index"] });
  }, [composerName]);

  // Solo se pintan resultados del pipeline si la última búsqueda es de ESTE compositor:
  // evita mostrar en vacío/adelantado o resultados de una búsqueda anterior.
  const isCurrent =
    (lastRequest?.composer ?? "").trim().toLowerCase() === composerName.trim().toLowerCase();
  const pipelineWorks = isCurrent && data?.results ? groupWorks(data.results) : [];
  const pending =
    !isCurrent || loading || polling || data?.status === "running" || data?.status === undefined;

  if (pending && pipelineWorks.length === 0) {
    return (
      <div className="mt-2 rounded-md border border-osap-border bg-osap-bg p-3">
        <div className="flex items-center justify-between gap-2 text-sm">
          <span className="flex items-center gap-2 text-osap-muted">
            <span className="inline-block h-3 w-3 animate-spin rounded-full border-2 border-osap-accent border-t-transparent" />
            {t("search.searching")}
          </span>
          <span className="text-xs text-osap-muted">{data?.progress ?? 0}%</span>
        </div>
        <div className="mt-2 h-1.5 overflow-hidden rounded bg-osap-border">
          <div className="h-full bg-osap-accent transition-all" style={{ width: `${data?.progress ?? 5}%` }} />
        </div>
        {data?.providers && data.providers.length > 0 ? (
          <div className="mt-2 flex flex-wrap gap-1.5">
            {data.providers.map((p) => (
              <span
                key={p}
                className="inline-flex items-center gap-1 rounded-full border border-osap-border bg-osap-surface px-2 py-0.5 text-xs text-osap-ink"
              >
                <span className="text-green-600">✓</span>
                {p}
              </span>
            ))}
          </div>
        ) : null}
      </div>
    );
  }
  if (pipelineWorks.length === 0) {
    return <p className="py-2 text-sm text-osap-muted">{t("states.empty")}</p>;
  }
  return (
    <div className="mt-2 rounded-md bg-osap-bg p-2">
      <WorksListModule works={pipelineWorks} />
    </div>
  );
}



