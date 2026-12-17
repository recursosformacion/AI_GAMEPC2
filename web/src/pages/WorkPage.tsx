import { useEffect, useState, type ReactNode } from "react";
import { Link, useParams } from "react-router-dom";
import { apiClient } from "../api/ApiClient";
import type { OsapWorkDetails } from "../api/types";
import { Spinner } from "../components/Spinner";
import { RepresentationActions } from "../components/RepresentationActions";
import { SaveToWorkspaceButton } from "../components/SaveToWorkspaceButton";
import { VideosLink } from "../components/VideosLink";
import { useI18n } from "../i18n/I18n";
import { usePublicWork } from "../state/publicWork";

function canonicalWorkId(raw: string): string {
  return raw.startsWith("index-") ? raw : `index-${raw}`;
}

function Field({ label, value }: { label: string; value: ReactNode }) {
  if (value === null || value === undefined || value === "") return null;
  return (
    <div className="min-w-0">
      <dt className="text-[11px] font-semibold uppercase tracking-wide text-osap-muted">{label}</dt>
      <dd className="mt-0.5 break-words text-sm text-osap-ink">{value === 0 ? "0" : value}</dd>
    </div>
  );
}

function Fieldset({ title, children }: { title: string; children: ReactNode }) {
  return (
    <fieldset className="rounded-lg border border-osap-border-strong bg-osap-surface p-4">
      <legend className="px-2 font-display text-base font-semibold text-osap-ink">{title}</legend>
      {children}
    </fieldset>
  );
}

type Tab = "resumen" | "evidencia" | "proveedores";

export function WorkPage() {
  const { id = "" } = useParams();
  const { t } = useI18n();
  const sheet = usePublicWork((s) => s.sheet);
  const state = usePublicWork((s) => s.status);
  const loadedId = usePublicWork((s) => s.loadedId);
  const load = usePublicWork((s) => s.load);
  const canonicalId = canonicalWorkId(id);
  const [tab, setTab] = useState<Tab>("resumen");
  const [osap, setOsap] = useState<OsapWorkDetails | null>(null);

  useEffect(() => {
    if (loadedId === canonicalId) return;
    void load(canonicalId);
  }, [canonicalId, loadedId, load]);

  useEffect(() => {
    if (!sheet) return;
    let alive = true;
    apiClient
      .getOsapWorkDetails(canonicalId)
      .then((data) => { if (alive) setOsap(data); })
      .catch(() => { /* la ficha del índice sigue siendo válida */ });
    return () => { alive = false; };
  }, [canonicalId, sheet]);

  if (state === "idle" || state === "loading") return <Spinner label={t("states.loading")} />;
  if (state === "missing" || sheet === null) {
    return (
      <div className="space-y-1 py-16 text-center">
        <p className="text-osap-ink">{t("empty.noWorksFound")}</p>
        <p className="text-sm text-osap-muted">{t("empty.tryAnother")}</p>
      </div>
    );
  }

  const work = sheet.work as typeof sheet.work & {
    attr_type?: string | null;
    attribution_note?: string | null;
    musical_key?: string | null;
    epoch?: string | null;
    description?: string | null;
    duration?: string | null;
    measures?: string | number | null;
    pages?: string | number | null;
    parts?: string | number | null;
    complexity?: string | null;
    license?: string | null;
    genres?: string | null;
    tags?: string | null;
    ensembles?: string | null;
    updated_at?: string | null;
    access_count?: number | null;
    votes?: number | null;
  };
  const providers = Array.from(new Set(sheet.representations.map((r) => r.provider)));
  // Datos ricos pedidos a OSAP al abrir la ficha; el índice queda como respaldo.
  const d = osap;
  const sourceUrl = d?.source_url ?? null;
  const year = d?.year ?? work.year;
  const composerText = d?.composer ?? work.composer;
  const catalogue = d?.catalogue ?? work.catalogue;
  const musicalKey = d?.musical_key ?? work.musical_key;
  const description = d?.description ?? work.description;
  const formatCount = new Set(sheet.representations.map((r) => r.format)).size;
  const stats = work.stats;
  const videosWorkId = work.work_id ?? canonicalId;

  const attribution = [
    d?.attribution_type ?? work.attr_type,
    d?.attribution_note ?? work.attribution_note,
  ]
    .filter(Boolean)
    .join(" · ");
  const composerField = composerText || attribution;
  const attributionExtra = composerText && attribution ? attribution : null;
  const duration = d?.duration ?? work.duration;
  const measures = d?.measures ?? work.measures;
  const pages = d?.pages ?? work.pages;
  const parts = d?.parts ?? work.parts;
  const complexity = d?.complexity ?? work.complexity;
  const license = d?.license ?? work.license;
  const genres = d?.genres?.length ? d.genres.join(", ") : work.genres;
  const tags = d?.tags ?? work.tags;
  const ensembles = d?.instruments?.length
    ? d.instruments.join(", ")
    : d?.parts_names?.length
      ? d.parts_names.join(", ")
      : work.ensembles;
  const updated = d?.updated_at ?? work.updated_at;

  return (
    <div className="space-y-4">
      <nav className="text-xs text-osap-muted" aria-label="breadcrumb">
        <Link to="/" className="hover:text-osap-accent">Inicio</Link> ›{" "}
        <Link to="/explore" className="hover:text-osap-accent">Obras</Link>
      </nav>

      <header className="border-b border-osap-border pb-3">
        <h1 className="font-display text-3xl font-semibold text-osap-ink">{work.title}</h1>
        <p className="mt-1 text-sm text-osap-muted">
          {[work.composer, work.catalogue, attribution].filter(Boolean).join(" · ") || "—"}
        </p>
        {sourceUrl ? (
          <a
            href={sourceUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="mt-1 inline-block text-xs text-osap-accent hover:underline"
          >
            Página de la obra
          </a>
        ) : null}
        <div className="mt-2 flex flex-wrap gap-2 text-xs">
          {year != null ? <span className="rounded bg-osap-accent-soft px-2 py-0.5">{year}</span> : null}
          {musicalKey ? <span className="rounded bg-osap-accent-soft px-2 py-0.5">{musicalKey}</span> : null}
          <span className="rounded bg-osap-accent-soft px-2 py-0.5">
            {sheet.representations.length} representaciones
          </span>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <VideosLink
            workId={videosWorkId}
            title={work.title}
            composer={composerText || work.composer}
            label="Buscar vídeos en YouTube"
          />
          <Link
            to={`/corrections?kind=work&entity_id=${encodeURIComponent(canonicalId)}`}
            className="inline-flex items-center gap-1.5 rounded-lg border border-osap-border bg-white px-3 py-1.5 text-xs font-semibold text-osap-ink shadow-sm transition hover:border-osap-accent hover:text-osap-accent"
          >
            Solicitar modificación
          </Link>
          <Link
            to={`/mis/aportaciones?target_id=${encodeURIComponent(canonicalId)}&title=${encodeURIComponent(work.title)}`}
            className="inline-flex items-center gap-1.5 rounded-lg border border-osap-accent/40 bg-osap-accent-soft/50 px-3 py-1.5 text-xs font-semibold text-osap-accent transition hover:bg-osap-accent-soft"
          >
            + Aportar partitura / recurso
          </Link>
        </div>
      </header>

      <section className="rounded-lg border border-osap-border-strong bg-osap-surface shadow-sm">
        <div className="flex flex-wrap gap-1 border-b border-osap-border p-2" role="tablist">
          {([
            ["resumen", "Resumen"],
            ["evidencia", "Evidencia"],
            ["proveedores", "Proveedores"],
          ] as const).map(([key, label]) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={tab === key}
              onClick={() => setTab(key)}
              className={`rounded px-3 py-1.5 text-sm font-semibold ${
                tab === key ? "bg-osap-accent-soft text-osap-accent" : "text-osap-ink hover:bg-osap-accent-soft/60"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="space-y-4 p-4">
          {tab === "resumen" ? (
            <>
              <p className="text-sm leading-relaxed text-osap-ink">
                <strong>{work.title}</strong>
                {catalogue ? ` (${catalogue})` : ""}
                {composerText ? ` es una obra de ${composerText}` : " es una obra del catálogo"}
                {work.epoch ? ` (${work.epoch})` : ""}
                {year != null ? `, fechada en ${year}` : ""}
                {musicalKey ? `, en tonalidad de ${musicalKey}` : ""}
                {d?.instrumentation ?? work.instrumentation
                  ? `, para ${d?.instrumentation ?? work.instrumentation}`
                  : ""}
                .{" "}
                {sheet.representations.length > 0
                  ? `Disponible en ${sheet.representations.length} ${
                      sheet.representations.length === 1 ? "edición o recurso" : "ediciones y recursos"
                    }${providers.length > 0 ? ` procedentes de ${providers.join(", ")}` : ""}.`
                  : ""}
              </p>

              <Fieldset title="Datos de la obra">
                <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  <Field label={composerText ? "Compositor" : "Compositor / atribución"} value={composerField} />
                  {attributionExtra ? <Field label="Atribución / notas" value={attributionExtra} /> : null}
                  <Field label="Catálogo" value={catalogue} />
                  <Field label="Año" value={year} />
                  <Field label="Tonalidad" value={musicalKey} />
                  <Field label="Época" value={work.epoch} />
                  <Field label="Descripción" value={description} />
                  <Field label="Instrumentación" value={d?.instrumentation ?? work.instrumentation} />
                  <Field label="ID de índice" value={work.work_id} />
                </dl>
              </Fieldset>

              {(duration || measures || pages || parts || complexity || license || genres || tags || ensembles) ? (
                <Fieldset title="Características">
                  <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                    <Field label="Duración" value={duration} />
                    <Field label="Compases" value={measures} />
                    <Field label="Páginas" value={pages} />
                    <Field label="Partes" value={parts} />
                    <Field label="Complejidad" value={complexity} />
                    <Field label="Licencia" value={license} />
                    <Field label="Géneros" value={genres} />
                    <Field label="Tags" value={tags} />
                    <Field label="Ensembles" value={ensembles} />
                  </dl>
                </Fieldset>
              ) : null}

              <Fieldset title="Estadísticas">
                <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  <Field label="Representaciones" value={sheet.representations.length} />
                  <Field label="Proveedores" value={providers.length} />
                  <Field label="Formatos" value={formatCount} />
                  <Field label="Consultas" value={stats?.consults} />
                  <Field label="Descargas" value={stats?.downloads} />
                  <Field label="Última actividad" value={stats?.last_day} />
                  <Field label="Actualizado" value={updated} />
                </dl>
              </Fieldset>
            </>
          ) : null}

          {tab === "evidencia" ? (
            <p className="text-sm text-osap-muted">—</p>
          ) : null}

          {tab === "proveedores" ? (
            providers.length > 0 ? (
              <ul className="flex flex-wrap gap-2">
                {providers.map((provider) => (
                  <li key={provider} className="rounded bg-osap-accent-soft px-2 py-0.5 text-sm text-osap-ink">
                    {provider}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-osap-muted">—</p>
            )
          ) : null}
        </div>
      </section>

      <section className="space-y-2">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="font-display text-xl font-semibold text-osap-ink">Representaciones</h2>
          <Link to="/herramientas" className="text-xs text-osap-accent hover:underline">
            ¿Cómo abrir MXL, ABC, MEI o LilyPond? →
          </Link>
        </div>
        {sheet.representations.length === 0 ? (
          <p className="text-sm text-osap-muted">{t("work.noResources")}</p>
        ) : (
          <ul className="space-y-1">
            {sheet.representations.map((rep, index) => {
              return (
                <li
                  key={rep.id ?? `${rep.provider}-${rep.format}-${index}`}
                  className="flex flex-wrap items-center justify-between gap-2 rounded border border-osap-border-strong bg-osap-surface px-3 py-2 text-sm"
                >
                  <span className="min-w-0">
                    <span className="block truncate font-medium text-osap-ink">
                      {rep.title ?? rep.id ?? `${rep.provider} · ${rep.format}`}
                    </span>
                    <span className="text-xs text-osap-muted">
                      {rep.provider} · {rep.format}
                    </span>
                  </span>
                  <span className="flex shrink-0 items-center gap-1">
                    <VideosLink
                      workId={videosWorkId}
                      title={work.title}
                      composer={composerText || work.composer}
                      resourceId={rep.id}
                      variant="icon"
                      label="Buscar vídeos de esta representación"
                    />
                    <SaveToWorkspaceButton
                      workId={work.work_id ?? canonicalId}
                      workTitle={work.title}
                      composer={composerText || work.composer}
                      representation={rep}
                    />
                    <RepresentationActions representation={rep} workTitle={work.title} variant="icons" />
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}

