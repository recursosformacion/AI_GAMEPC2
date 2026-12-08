import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Envelope } from "../components/Envelope";
import { PageHero } from "../components/PageHero";
import { useI18n } from "../i18n/I18n";
import { ssrClassification } from "../ssr/classification";
import { useEnsembles } from "../state/classification";

export function EnsemblesPage() {
  const { t } = useI18n();
  const { data, loading, error, list } = useEnsembles();
  const fallback = ssrClassification("ensembles");
  const rows = data ?? fallback ?? null;
  const [q, setQ] = useState("");

  useEffect(() => {
    void list();
  }, [list]);

  return (
    <div className="space-y-6">
      <PageHero
        eyebrow={t("classification.label")}
        title={t("ensembles.title")}
        subtitle={t("ensembles.subtitle")}
        pills={["Coros, orquestas, bandas y cámara", "Busca repertorio por formación"]}
      />

      <input
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder={t("ensembles.filterPlaceholder")}
        className="w-full rounded-xl border border-osap-border bg-osap-surface px-4 py-2.5 text-sm shadow-sm focus:border-osap-accent focus:outline-none"
      />

      <Envelope loading={loading} error={error} data={rows} emptyMessage={t("states.empty")}>
        {(ensembles) => {
          const query = q.trim().toLowerCase();
          const filtered = query
            ? ensembles.filter(
                (e) =>
                  e.name.toLowerCase().includes(query) || e.code.toLowerCase().includes(query),
              )
            : ensembles;
          if (filtered.length === 0) {
            return <p className="text-sm text-osap-muted">{t("states.empty")}</p>;
          }
          return (
            <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {filtered.map((ensemble) => (
                <li
                  key={ensemble.id}
                  className="flex flex-col justify-between rounded-2xl border border-osap-border bg-osap-surface p-5 shadow-card transition hover:-translate-y-0.5 hover:border-osap-accent/40"
                >
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <h2 className="text-lg text-osap-ink">{ensemble.name}</h2>
                      <span className="rounded bg-osap-accent-soft px-2 py-0.5 text-[11px] font-semibold text-osap-accent">
                        {ensemble.code}
                      </span>
                    </div>
                    {ensemble.description ? (
                      <p className="mt-2 text-sm text-osap-muted">{ensemble.description}</p>
                    ) : (
                      <p className="mt-2 text-xs italic text-osap-muted">{t("ensembles.pending")}</p>
                    )}
                  </div>
                  <div className="mt-4 border-t border-osap-border pt-3 text-xs font-semibold">
                    <Link
                      to={`/obras?q=${encodeURIComponent(ensemble.name)}`}
                      className="text-osap-accent hover:underline"
                    >
                      Buscar repertorio →
                    </Link>
                  </div>
                </li>
              ))}
            </ul>
          );
        }}
      </Envelope>
    </div>
  );
}
