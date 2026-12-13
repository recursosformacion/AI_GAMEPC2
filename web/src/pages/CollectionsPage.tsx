// Páginas temáticas curadas (/colecciones y /colecciones/:slug) respaldadas por
// `osap_storage.curated_collections` y obras reales del índice público.

import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { apiClient, type CuratedCollection, type CuratedCollectionDetail } from "../api/ApiClient";
import { PageHero } from "../components/PageHero";

export function CollectionsPage() {
  const { slug } = useParams<{ slug?: string }>();
  const [collections, setCollections] = useState<CuratedCollection[]>([]);
  const [detail, setDetail] = useState<CuratedCollectionDetail | null>(null);
  const [offset, setOffset] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const LIMIT = 30;

  useEffect(() => {
    setOffset(0);
  }, [slug]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    if (!slug) {
      apiClient
        .getCollections()
        .then((res) => {
          if (!cancelled) {
            setCollections(res.items ?? []);
            setDetail(null);
          }
        })
        .catch((err: unknown) => {
          if (!cancelled) setError(err instanceof Error ? err.message : String(err));
        })
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
    } else {
      apiClient
        .getCollection(slug, LIMIT, offset)
        .then((res) => {
          if (!cancelled) {
            setDetail(res);
          }
        })
        .catch((err: unknown) => {
          if (!cancelled) setError(err instanceof Error ? err.message : String(err));
        })
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
    }
    return () => {
      cancelled = true;
    };
  }, [slug, offset]);

  if (!slug) {
    return (
      <div className="space-y-6">
        <PageHero
          eyebrow="Selecciones editoriales"
          title="Colecciones temáticas de partituras"
          subtitle="Rutas curadas por repertorio, orgánico vocal e instrumento para músicos, coralistas y directores."
          pills={["Dominio público y CC", "Enlace directo a fichas", "MusicXML, MEI y PDF"]}
        />
        {loading ? (
          <p className="py-8 text-center text-sm text-osap-muted">Cargando colecciones…</p>
        ) : error ? (
          <div className="rounded border border-red-300 bg-red-50 p-4 text-sm text-red-700">
            {error}
          </div>
        ) : (
          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
            {collections.map((col) => (
              <Link
                key={col.slug}
                to={`/colecciones/${encodeURIComponent(col.slug)}`}
                className="group flex flex-col justify-between rounded-xl border border-osap-border bg-osap-surface p-5 transition hover:border-osap-accent"
              >
                <div>
                  {col.filter_editable && (
                    <span className="inline-block rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
                      Editables / interactivas
                    </span>
                  )}
                  <h2 className="mt-2 font-display text-lg font-semibold text-osap-ink group-hover:text-osap-accent">
                    {col.title}
                  </h2>
                  <p className="mt-1.5 text-sm text-osap-muted">{col.subtitle}</p>
                </div>
                <span className="mt-4 text-xs font-semibold text-osap-accent">
                  Ver repertorio →
                </span>
              </Link>
            ))}
          </div>
        )}
      </div>
    );
  }

  const col = detail?.collection;
  const items = detail?.items ?? [];
  const total = detail?.total ?? 0;

  return (
    <div className="space-y-6">
      {loading && !col ? (
        <p className="py-8 text-center text-sm text-osap-muted">Cargando colección…</p>
      ) : error || !col ? (
        <div className="rounded border border-osap-border bg-osap-surface p-6">
          <h1 className="font-display text-xl font-semibold text-osap-ink">
            Colección no encontrada
          </h1>
          <p className="mt-2 text-sm text-osap-muted">{error ?? "No existe esta colección."}</p>
          <Link to="/colecciones" className="mt-4 inline-block text-sm text-osap-accent underline">
            ← Volver a colecciones
          </Link>
        </div>
      ) : (
        <>
          <PageHero
            eyebrow="Colección temática"
            title={col.title}
            subtitle={col.subtitle}
            pills={[
              `${total.toLocaleString("es-ES")} obras`,
              ...(col.filter_editable ? ["Formatos editables / audio"] : ["PDF, MusicXML y MEI"]),
            ]}
          >
            <div className="flex flex-wrap gap-2 text-xs">
              <Link
                to="/colecciones"
                className="rounded-full bg-white/15 px-3 py-1 font-medium text-white hover:bg-white/25"
              >
                ← Todas las colecciones
              </Link>
              <Link
                to="/herramientas"
                className="rounded-full bg-white/15 px-3 py-1 font-medium text-white hover:bg-white/25"
              >
                Herramientas para abrir partituras →
              </Link>
              {col.blog_url && (
                <a
                  href={col.blog_url}
                  target="_blank"
                  rel="noreferrer"
                  className="rounded-full bg-white/15 px-3 py-1 font-medium text-white hover:bg-white/25"
                >
                  Artículos en el Blog OSAP ↗
                </a>
              )}
            </div>
          </PageHero>

          <section className="rounded-xl border border-osap-border bg-osap-surface p-5 text-sm leading-relaxed text-osap-ink">
            {col.editorial_text}
          </section>

          <section className="space-y-3">
            <ul className="divide-y divide-osap-border rounded-xl border border-osap-border bg-osap-surface">
              {items.map((item) => {
                const href =
                  item.public_id && item.slug
                    ? `/obras/${encodeURIComponent(item.public_id)}/${item.slug}`
                    : null;
                return (
                  <li key={item.public_id ?? item.id} className="flex items-center justify-between gap-3 p-4">
                    <div className="min-w-0 flex-1">
                      {href ? (
                        <Link
                          to={href}
                          className="font-medium text-osap-ink hover:text-osap-accent hover:underline"
                        >
                          {item.composer ? `${item.composer} — ${item.title}` : item.title}
                        </Link>
                      ) : (
                        <span className="font-medium text-osap-ink">{item.title}</span>
                      )}
                      {item.instrumentation && (
                        <p className="mt-0.5 text-xs text-osap-muted">{item.instrumentation}</p>
                      )}
                    </div>
                    {item.has_editable && (
                      <span className="shrink-0 rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
                        Editable
                      </span>
                    )}
                  </li>
                );
              })}
            </ul>

            {total > LIMIT && (
              <div className="flex items-center justify-between text-xs text-osap-muted">
                <span>
                  Mostrando {offset + 1}–{Math.min(offset + LIMIT, total)} de{" "}
                  {total.toLocaleString("es-ES")}
                </span>
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={offset === 0}
                    onClick={() => setOffset((o) => Math.max(0, o - LIMIT))}
                    className="rounded border border-osap-border px-3 py-1 disabled:opacity-40"
                  >
                    Anterior
                  </button>
                  <button
                    type="button"
                    disabled={offset + LIMIT >= total}
                    onClick={() => setOffset((o) => o + LIMIT)}
                    className="rounded border border-osap-border px-3 py-1 disabled:opacity-40"
                  >
                    Siguiente
                  </button>
                </div>
              </div>
            )}
          </section>

          {col.faq.length > 0 && (
            <section className="rounded-xl border border-osap-border bg-osap-surface p-5">
              <h2 className="font-display text-lg font-semibold text-osap-ink">
                Preguntas frecuentes
              </h2>
              <div className="mt-3 divide-y divide-osap-border">
                {col.faq.map((entry, idx) => (
                  <details key={idx} className="py-2.5">
                    <summary className="cursor-pointer text-sm font-medium text-osap-ink">
                      {entry.q}
                    </summary>
                    <p className="mt-1.5 text-sm text-osap-muted">{entry.a}</p>
                  </details>
                ))}
              </div>
            </section>
          )}
        </>
      )}
    </div>
  );
}

export default CollectionsPage;
