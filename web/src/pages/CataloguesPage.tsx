import { useEffect } from "react";
import { Link } from "react-router-dom";
import { Envelope } from "../components/Envelope";
import { PageHero } from "../components/PageHero";
import { useI18n } from "../i18n/I18n";
import { ssrClassification } from "../ssr/classification";
import { useCatalogues } from "../state/classification";

export function CataloguesPage() {
  const { t } = useI18n();
  const { data, loading, error, list } = useCatalogues();
  const fallback = ssrClassification("catalogues");
  const rows = data ?? fallback ?? null;
  useEffect(() => {
    void list();
  }, [list]);

  return (
    <div className="space-y-6">
      <PageHero
        eyebrow={t("classification.label")}
        title={t("catalogues.title")}
        subtitle={t("catalogues.subtitle")}
        pills={["Prefijos temáticos (BWV, KV, Op., Hob., RV…)", "Pulsa un catálogo para buscar sus obras"]}
      />

      <Envelope loading={loading} error={error} data={rows} emptyMessage={t("states.empty")}>
        {(catalogues) => (
          <ul className="grid gap-4 sm:grid-cols-2">
            {catalogues.map((cat) => (
              <li
                key={cat.id}
                className="flex flex-col justify-between rounded-2xl border border-osap-border bg-osap-surface p-5 shadow-card transition hover:-translate-y-0.5 hover:border-osap-accent/40"
              >
                <div>
                  <div className="flex flex-wrap items-center gap-2.5">
                    <span className="rounded-lg bg-osap-accent-soft px-2.5 py-1 text-xs font-bold tracking-wide text-osap-accent">
                      {cat.prefix}
                    </span>
                    <h2 className="text-xl text-osap-ink">{cat.catalogue_name}</h2>
                  </div>
                  {cat.composer ? (
                    <p className="mt-1.5 text-xs font-medium text-osap-muted">{cat.composer}</p>
                  ) : null}
                  {cat.description ? (
                    <p className="mt-2 text-sm leading-relaxed text-osap-muted">{cat.description}</p>
                  ) : null}
                </div>
                <div className="mt-4 border-t border-osap-border pt-3 text-xs font-semibold">
                  <Link
                    to={`/obras?q=${encodeURIComponent(cat.prefix)}`}
                    className="text-osap-accent hover:underline"
                  >
                    Buscar obras «{cat.prefix}» →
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
