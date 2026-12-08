import { useEffect } from "react";
import { Link } from "react-router-dom";
import { Envelope } from "../components/Envelope";
import { PageHero } from "../components/PageHero";
import { useI18n } from "../i18n/I18n";
import { ssrClassification } from "../ssr/classification";
import { useGenres } from "../state/classification";

export function GenresPage() {
  const { t } = useI18n();
  const { data, loading, error, list } = useGenres();
  const fallback = ssrClassification("genres");
  const rows = data ?? fallback ?? null;
  useEffect(() => {
    void list();
  }, [list]);

  return (
    <div className="space-y-6">
      <PageHero
        eyebrow={t("classification.label")}
        title={t("genres.title")}
        subtitle={t("genres.subtitle")}
        pills={["Repertorio por forma musical", "Acceso directo a obras y compositores"]}
      />

      <Envelope loading={loading} error={error} data={rows} emptyMessage={t("states.empty")}>
        {(genres) => (
          <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {genres.map((genre) => (
              <li
                key={genre.id}
                className="flex flex-col justify-between rounded-2xl border border-osap-border bg-osap-surface p-5 shadow-card transition hover:-translate-y-0.5 hover:border-osap-accent/40"
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <h2 className="text-xl text-osap-ink">{genre.name}</h2>
                    {genre.works_count != null ? (
                      <span className="shrink-0 rounded-full bg-osap-accent-soft px-2.5 py-0.5 text-[11px] font-semibold text-osap-accent">
                        {genre.works_count.toLocaleString("es-ES")}
                      </span>
                    ) : null}
                  </div>
                  {genre.description ? (
                    <p className="mt-2 text-sm leading-relaxed text-osap-muted">{genre.description}</p>
                  ) : null}
                </div>
                <div className="mt-4 flex items-center gap-4 border-t border-osap-border pt-3 text-xs font-semibold">
                  <Link to={`/obras?genre=${genre.id}`} className="text-osap-accent hover:underline">
                    Ver obras →
                  </Link>
                  <Link
                    to={`/composers?genre=${genre.id}`}
                    className="text-osap-muted hover:text-osap-accent hover:underline"
                  >
                    Compositores →
                  </Link>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Envelope>
    </div>
  );
}
