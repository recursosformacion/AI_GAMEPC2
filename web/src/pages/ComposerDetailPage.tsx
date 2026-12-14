import { useEffect, useState, type ReactNode } from "react";
import { Link, useParams } from "react-router-dom";
import { apiClient, type ComposerReachStats } from "../api/ApiClient";
import { Card } from "../components/Card";
import { Spinner } from "../components/Spinner";
import { WorksListModule } from "../components/WorksListModule";
import { useAuth } from "../state/auth";
import { useComposers } from "../state/composers";

// Ficha del compositor. Es la misma vista para el público y para el área de admin: aquí
// siempre es de solo lectura; si el usuario es admin se ofrece el acceso a la edición.
// Replica la ficha HTML que servía /compositor/<id>/<slug>.
function Field({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-[11px] font-semibold uppercase tracking-wide text-osap-muted">{label}</dt>
      <dd className="mt-0.5 whitespace-pre-line break-words text-sm text-osap-ink">{value || "—"}</dd>
    </div>
  );
}

export function ComposerDetailPage() {
  const { personId = "" } = useParams<{ personId: string }>();
  const biography = useComposers((s) => s.biography);
  const works = useComposers((s) => s.works);
  const worksFor = useComposers((s) => s.worksFor);
  const fetchBiography = useComposers((s) => s.fetchBiography);
  const fetchWorks = useComposers((s) => s.fetchWorks);
  const indexWorks = useComposers((s) => s.indexWorks);
  const indexWorksFor = useComposers((s) => s.indexWorksFor);
  const fetchIndexWorks = useComposers((s) => s.fetchIndexWorks);
  const isAdmin = useAuth((s) => s.isAdmin());
  const loading = useComposers((s) => s.loading);
  const [reachStats, setReachStats] = useState<ComposerReachStats | null>(null);

  useEffect(() => {
    let cancelled = false;
    setReachStats(null);
    if (!personId) return;
    apiClient
      .getComposerStats(personId)
      .then((data) => {
        if (!cancelled) setReachStats(data);
      })
      .catch(() => {
        if (!cancelled) setReachStats(null);
      });
    return () => {
      cancelled = true;
    };
  }, [personId]);

  useEffect(() => {
    if (biography?.id !== personId) void fetchBiography(personId);
  }, [biography?.id, fetchBiography, personId]);

  useEffect(() => {
    if (worksFor !== personId) void fetchWorks(personId, 200, 0);
  }, [fetchWorks, personId, worksFor]);

  useEffect(() => {
    if (indexWorksFor !== personId) void fetchIndexWorks(personId, 300, 0);
  }, [fetchIndexWorks, indexWorksFor, personId]);

  const indexRows = indexWorks?.items ?? [];
  const normalizeTitle = (value: string) => {
    const text = value
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      // El título del índice puede llevar catálogo detrás; no identifica la obra.
      .replace(/\b(bwv|swv|op|kv|k|w|jwwv|gwv|rv|ljw|ijb)\s*\.?\s*\d+[a-z0-9/.-]*.*$/i, " ")
      // Variante ortográfica alemana habitual entre índice y búsqueda.
      .replace(/\bnoth\b/g, "not");
    return text.replace(/[^a-z0-9]+/g, " ").trim();
  };
  const indexByTitle = new Map(indexRows.map((w) => [normalizeTitle(w.title), w.work_id]));
  const indexIds = new Set(indexRows.map((w) => String(w.work_id)));
  const asFichaId = (value: unknown) => {
    const text = String(value ?? "").trim();
    if (!text) return null;
    return text.startsWith("index-") ? text : `index-${text}`;
  };
  // Las obras que vienen de la búsqueda llevan `work-<uuid>`; la ficha pública usa
  // `index-<n>`. Un `index-*` solo es fiable si pertenece al índice de ESTE compositor.
  const fichaIdFor = (workId: string | number, title: string): string | null => {
    const raw = String(workId ?? "");
    if (raw.startsWith("index-") && indexIds.has(raw)) return raw;
    for (const candidate of [title, title.split(" - ")[0] ?? title]) {
      const found = indexByTitle.get(normalizeTitle(candidate));
      if (found) return asFichaId(found);
    }
    return null;
  };
  const worksLoading = loading || (indexRows.length === 0 && !works);

  if (biography === null) return <Spinner label="Cargando ficha…" />;

  const b = biography;
  const years =
    b.birth_year || b.death_year
      ? `${b.birth_year ?? "?"}–${b.death_year ?? "?"}`
      : null;
  const references = (b.biography_references ?? []).filter(Boolean);

  return (
    <div className="space-y-4">
      <nav className="text-xs text-osap-muted" aria-label="breadcrumb">
        <Link to="/" className="hover:text-osap-accent">Inicio</Link> ›{" "}
        <Link to="/composers" className="hover:text-osap-accent">Compositores</Link> ›{" "}
        <span>{b.name}</span>
      </nav>

      <header className="border-b border-osap-border pb-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <h1 className="font-display text-3xl font-semibold text-osap-ink">{b.name}</h1>
          <div className="flex flex-wrap items-center gap-2">
            <Link
              to={`/corrections?kind=composer&entity_id=${encodeURIComponent(personId)}`}
              className="rounded-lg border border-osap-border bg-white px-3 py-1.5 text-xs font-semibold text-osap-ink shadow-sm transition hover:border-osap-accent hover:text-osap-accent"
            >
              Solicitar modificación
            </Link>
            {isAdmin ? (
              <Link
                to={`/admin/composers/${encodeURIComponent(personId)}`}
                className="rounded-lg border border-osap-accent/40 bg-osap-accent-soft/60 px-3 py-1.5 text-xs font-semibold text-osap-accent hover:bg-osap-accent-soft"
              >
                Editar (Admin)
              </Link>
            ) : null}
          </div>
        </div>
        <div className="mt-2 flex flex-wrap gap-2 text-xs">
          {years ? <span className="rounded bg-osap-accent-soft px-2 py-0.5">{years}</span> : null}
          {b.biography_era ? <span className="rounded bg-osap-accent-soft px-2 py-0.5">{b.biography_era}</span> : null}
          {b.biography_nationality ? (
            <span className="rounded bg-osap-accent-soft px-2 py-0.5">{b.biography_nationality}</span>
          ) : null}
          <span className="rounded bg-osap-accent-soft px-2 py-0.5">
            {b.works_count ?? works?.total ?? indexRows.length} obras
          </span>
        </div>
      </header>

      {reachStats && (
        <section
          aria-label="Estadísticas de alcance"
          className="rounded-lg border border-osap-border bg-osap-surface p-4 shadow-sm"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-xs font-semibold uppercase tracking-wide text-osap-muted">
              Alcance en OpenMusicRepository
            </h2>
            <Link
              to="/para-compositores"
              className="text-xs font-medium text-osap-accent hover:underline"
            >
              ¿Eres el compositor o titular? Enlaza tu web oficial →
            </Link>
          </div>
          <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="rounded-md bg-osap-bg/70 px-3 py-2">
              <div className="text-lg font-semibold text-osap-ink">
                {reachStats.works_count.toLocaleString("es-ES")}
              </div>
              <div className="text-[11px] text-osap-muted">Obras indexadas</div>
            </div>
            <div className="rounded-md bg-osap-bg/70 px-3 py-2">
              <div className="text-lg font-semibold text-osap-ink">
                {reachStats.representations_count.toLocaleString("es-ES")}
              </div>
              <div className="text-[11px] text-osap-muted">Ediciones y fuentes</div>
            </div>
            <div className="rounded-md bg-osap-bg/70 px-3 py-2">
              <div className="text-lg font-semibold text-osap-ink">
                {reachStats.consults_30d.toLocaleString("es-ES")}
              </div>
              <div className="text-[11px] text-osap-muted">Consultas (30 días)</div>
            </div>
            <div className="rounded-md bg-osap-bg/70 px-3 py-2">
              <div className="text-lg font-semibold text-osap-ink">
                {reachStats.downloads_total.toLocaleString("es-ES")}
              </div>
              <div className="text-[11px] text-osap-muted">
                Descargas totales
                {reachStats.downloads_30d > 0
                  ? ` (${reachStats.downloads_30d.toLocaleString("es-ES")} en 30 d)`
                  : ""}
              </div>
            </div>
          </div>
        </section>
      )}

      <fieldset className="rounded-lg border border-osap-border bg-osap-surface p-5 shadow-sm">
        <legend className="px-2 font-display text-lg font-semibold text-osap-ink">
          Identidad y nombre
        </legend>
        <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <Field label="Identificador" value={b.id} />
          <Field label="Nombre completo" value={b.name} />
          <Field label="Nombre de pila" value={b.given_name} />
          <Field label="Apellidos" value={b.family_name} />
          <Field label="Nombre para ordenar" value={b.sort_name} />
          <Field label="Visible" value={b.visible ? "Sí" : "No"} />
        </dl>
      </fieldset>

      <fieldset className="rounded-lg border border-osap-border bg-osap-surface p-5 shadow-sm">
        <legend className="px-2 font-display text-lg font-semibold text-osap-ink">
          Biografía
        </legend>
        <dl className="space-y-4">
          <Field label="Resumen" value={b.biography_summary} />
          <Field label="Época" value={b.biography_era} />
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="Nacionalidad" value={b.biography_nationality} />
            <Field label="Año de nacimiento" value={b.birth_year} />
            <Field label="Año de fallecimiento" value={b.death_year} />
          </div>
          <Field label="Dato clave" value={b.biography_key_fact} />
          <Field
            label="Referencias"
            value={
              references.length > 0 ? (
                <ul className="list-inside list-disc">
                  {references.map((ref) => (
                    <li key={ref}>{ref}</li>
                  ))}
                </ul>
              ) : null
            }
          />
        </dl>
      </fieldset>

      <Card title="Obras disponibles">
        {indexRows.length > 0 ? (
          <WorksListModule
            works={[]}
            fichaIdFor={fichaIdFor}
            fallbackWorks={indexRows.map((w) => ({
              work_id: w.work_id,
              title: w.title,
              catalogue: w.catalogue ?? null,
              representations: w.representations,
              providers: w.providers,
            }))}
          />
        ) : worksLoading ? (
          <Spinner label="Buscando obras…" />
        ) : (
          <p className="text-sm text-osap-muted">Todavía no hay obras indexadas para este compositor.</p>
        )}
      </Card>
    </div>
  );
}

