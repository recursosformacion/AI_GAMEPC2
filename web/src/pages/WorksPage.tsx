import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { apiClient } from "../api/ApiClient";
import type { WorkSearchItem } from "../api/types";
import { PageHero } from "../components/PageHero";
import { SearchHelp } from "../components/SearchHelp";
import { VideosLink } from "../components/VideosLink";
import { useGenres, useInstruments } from "../state/classification";
import { useEpochs } from "../state/epochs";
import { formatWorksCount, useCatalogStats } from "../state/catalogStats";

const LIMIT = 30;

function displayTitle(title: string, composer?: string | null): string {
  const name = (composer ?? "").trim();
  if (!name || name.length < 3) return title;
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const suffix = new RegExp(`\\s*[–—-]\\s*${escaped}\\s*$`, "i");
  const prefix = new RegExp(`^\\s*${escaped}\\s*[–—-]\\s*`, "i");
  return title.replace(suffix, "").replace(prefix, "").trim() || title;
}

function attributionLabel(value?: string | null): string | null {
  const key = (value ?? "").trim().toUpperCase();
  return (
    {
      ANONIMA: "Anónimo",
      TRADICIONAL: "Tradicional",
      DESCONOCIDO: "Desconocido",
      VARIOS: "Varios",
      POPULAR: "Popular",
    }[key] ?? null
  );
}

export function WorksPage() {
  const [searchParams] = useSearchParams();
  const epochs = useEpochs((s) => s.data);
  const loadEpochs = useEpochs((s) => s.list);
  const genres = useGenres();
  const instruments = useInstruments();
  const catalogStats = useCatalogStats((s) => s.data);
  const loadCatalogStats = useCatalogStats((s) => s.load);

  const initialQ = searchParams.get("q") ?? "";
  const [input, setInput] = useState(initialQ);
  const [query, setQuery] = useState(initialQ);
  const [epoch, setEpoch] = useState(searchParams.get("epoch") ?? "");
  const [genre, setGenre] = useState(searchParams.get("genre") ?? "");
  const [instrument, setInstrument] = useState(searchParams.get("instrument") ?? "");
  const [editableOnly, setEditableOnly] = useState(searchParams.get("editable") === "1" || searchParams.get("editable") === "true");
  const [offset, setOffset] = useState(0);
  const [items, setItems] = useState<WorkSearchItem[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const hasSearch = Boolean(query.trim() || epoch || genre || instrument || editableOnly);

  useEffect(() => {
    void loadEpochs();
    void genres.list();
    void instruments.list();
    void loadCatalogStats();
  }, [loadEpochs, genres.list, instruments.list, loadCatalogStats]);

  useEffect(() => {
    if (!hasSearch) {
      setItems([]);
      setTotal(0);
      setError(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    apiClient
      .searchWorksCatalog({
        q: query,
        epoch: epoch || undefined,
        genre: genre || undefined,
        instrument: instrument || undefined,
        editable: editableOnly || undefined,
        limit: LIMIT,
        offset,
      })
      .then((data) => {
        if (!cancelled) {
          setItems(data.items ?? []);
          setTotal(data.total ?? data.items?.length ?? 0);
        }
      })
      .catch((e: unknown) => {
        if (!cancelled) setError(e instanceof Error ? e.message : String(e));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [hasSearch, query, epoch, genre, instrument, editableOnly, offset]);

  const search = () => {
    setOffset(0);
    setQuery(input.trim());
  };

  const epochOptions = (epochs ?? []).filter((item) => (item.works_count ?? 0) > 0);
  const genreOptions = (genres.data ?? []).filter((item) => (item.works_count ?? 0) > 0);
  const instrumentOptions = [...(instruments.data ?? [])]
    .filter((item) => (item.works_count ?? 0) > 0)
    .sort(
      (a, b) =>
        (b.works_count ?? 0) - (a.works_count ?? 0) ||
        a.name_es.localeCompare(b.name_es),
    );

  return (
    <div className="space-y-6">
      <PageHero
        eyebrow="Catálogo de obras"
        title="Obras y partituras"
        subtitle={`Busca entre más de ${formatWorksCount(catalogStats, false)} obras por título, compositor o referencia de catálogo (BWV, KV, Op.) y combina filtros por época, género e instrumento.`}
        pills={["MusicXML, PDF y MIDI", "Filtros combinables", "Acceso directo a fichas"]}
      >
        <div className="flex flex-wrap gap-2 text-xs">
          <Link to="/epochs" className="rounded-full bg-white/15 px-3 py-1 font-medium text-white hover:bg-white/25">
            Explorar por épocas →
          </Link>
          <Link to="/genres" className="rounded-full bg-white/15 px-3 py-1 font-medium text-white hover:bg-white/25">
            Explorar por géneros →
          </Link>
          <Link to="/instruments" className="rounded-full bg-white/15 px-3 py-1 font-medium text-white hover:bg-white/25">
            Explorar por instrumentos →
          </Link>
        </div>
      </PageHero>

      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <div className="flex flex-1 gap-2">
          <input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") search();
            }}
            placeholder="Título o compositor: Bach*, *requiem*, J?hn…"
            aria-label="Buscar obras por título o compositor"
            className="w-full rounded-md border border-osap-border bg-osap-surface px-3 py-2 text-sm"
          />
          <button
            type="button"
            onClick={search}
            className="rounded-md bg-osap-accent px-4 py-2 text-sm text-white"
          >
            Buscar
          </button>
        </div>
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

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => {
            setOffset(0);
            setEditableOnly((prev) => !prev);
          }}
          aria-pressed={editableOnly}
          className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition ${
            editableOnly
              ? "border-emerald-600 bg-emerald-600 text-white"
              : "border-osap-border bg-osap-surface text-osap-ink hover:border-emerald-500/60"
          }`}
        >
          <span>♪</span>
          <span>Solo partituras editables / interactivas (MusicXML, MEI, LilyPond, ABC, MIDI)</span>
        </button>
        <Link
          to="/colecciones"
          className="inline-flex items-center gap-1 rounded-full border border-osap-border bg-osap-surface px-3 py-1.5 text-xs font-medium text-osap-accent hover:bg-osap-border/40"
        >
          Explorar colecciones temáticas →
        </Link>
      </div>

      {!hasSearch ? (
        <div className="rounded border border-osap-border bg-osap-surface p-5">
          <SearchHelp title="Busca una obra o combina los filtros" noun="obra" />
        </div>
      ) : error ? (
        <div className="rounded border border-red-300 bg-red-50 p-4 text-sm text-red-800">
          {error}
        </div>
      ) : loading ? (
        <p className="py-8 text-center text-sm text-osap-muted">Buscando obras…</p>
      ) : items.length === 0 ? (
        <div className="rounded border border-osap-border bg-osap-surface p-5">
          <h2 className="font-display text-lg font-semibold text-osap-ink">Sin resultados</h2>
          <p className="mt-1 text-sm text-osap-muted">
            Prueba con otro título, sin tildes, o quita algún filtro.
          </p>
        </div>
      ) : (
        <>
          <ul className="divide-y divide-osap-border rounded border border-osap-border bg-osap-surface">
            {items.map((item) => {
              const href =
                item.public_id && item.slug
                  ? `/obras/${encodeURIComponent(item.public_id)}/${item.slug}`
                  : null;
              const label = [
                item.composer ?? attributionLabel(item.attribution),
                displayTitle(item.title, item.composer),
              ]
                .filter(Boolean)
                .join(" — ");
              return (
                <li key={item.public_id ?? item.id} className="p-4">
                  <div className="flex items-center gap-2">
                    <div className="min-w-0 flex-1">
                      {href ? (
                        <Link
                          to={href}
                          className="font-display text-base font-semibold text-osap-accent hover:underline"
                        >
                          {label}
                        </Link>
                      ) : (
                        <span className="font-display text-base font-semibold text-osap-ink">
                          {label}
                        </span>
                      )}
                      <p className="mt-1 text-sm text-osap-muted">
                        {[item.year ?? null, item.catalogue].filter(Boolean).join(" · ")}
                      </p>
                      {item.instrumentation ? (
                        <p className="mt-1 line-clamp-2 text-xs text-osap-muted">
                          {item.instrumentation}
                        </p>
                      ) : null}
                      {item.representations ? (
                        <p className="mt-1 text-xs text-osap-muted">
                          {item.representations} representaciones
                          {item.providers ? ` · ${item.providers} proveedores` : ""}
                        </p>
                      ) : null}
                    </div>
                    {href ? (
                      <>
                        <Link
                          to={href}
                          className="shrink-0 rounded border border-osap-border px-2 py-1 text-xs font-medium text-osap-accent hover:bg-osap-bg"
                        >
                          Ficha
                        </Link>
                        <VideosLink
                          workId={item.public_id}
                          title={item.title}
                          composer={item.composer}
                          variant="compact"
                        />
                      </>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ul>
          <div className="flex items-center justify-between text-sm">
            <button
              type="button"
              disabled={offset === 0 || loading}
              onClick={() => setOffset(Math.max(0, offset - LIMIT))}
              className="rounded border border-osap-border px-3 py-1.5 disabled:opacity-40"
            >
              ← Anterior
            </button>
            <span className="text-osap-muted">
              Resultados {offset + 1}–{offset + items.length}
              {total > 0 ? ` de ${total}` : ""}
            </span>
            <button
              type="button"
              disabled={total > 0 ? offset + LIMIT >= total || loading : items.length < LIMIT || loading}
              onClick={() => setOffset(offset + LIMIT)}
              className="rounded border border-osap-border px-3 py-1.5 disabled:opacity-40"
            >
              Siguiente →
            </button>
          </div>
        </>
      )}

    </div>
  );
}
