import { useEffect } from "react";
import { Link } from "react-router-dom";
import { Envelope } from "../components/Envelope";
import { PageHero } from "../components/PageHero";
import { useI18n } from "../i18n/I18n";
import { ssrClassification } from "../ssr/classification";
import { useEpochs } from "../state/epochs";

function formatRange(
  start: number | null,
  end: number | null,
  since: string,
  until: string,
): string {
  if (start != null && end != null) return `${start}–${end}`;
  if (start != null) return `${since} ${start}`;
  if (end != null) return `${until} ${end}`;
  return "";
}

export function EpochsPage() {
  const { t } = useI18n();
  const { data, loading, error, list } = useEpochs();
  const fallback = ssrClassification("epochs");
  const rows = data ?? fallback ?? null;
  useEffect(() => {
    void list();
  }, [list]);

  return (
    <div className="space-y-6">
      <PageHero
        eyebrow={t("epochs.label")}
        title={t("epochs.title")}
        subtitle={t("epochs.subtitle")}
        pills={["Recorrido cronológico", "Pulsa cualquier periodo para filtrar el catálogo"]}
      />

      <Envelope loading={loading} error={error} data={rows} emptyMessage={t("states.empty")}>
        {(epochs) => (
          <ul className="grid gap-4 sm:grid-cols-2">
            {epochs.map((epoch) => {
              const range = formatRange(
                epoch.year_start,
                epoch.year_end,
                t("epochs.since"),
                t("epochs.until"),
              );
              return (
                <li
                  key={epoch.id}
                  className="flex flex-col justify-between rounded-2xl border border-osap-border bg-osap-surface p-5 shadow-card transition hover:-translate-y-0.5 hover:border-osap-accent/40"
                >
                  <div>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h2 className="text-2xl text-osap-ink">{epoch.title}</h2>
                      {range ? (
                        <span className="rounded-full bg-[#fbf4e4] px-3 py-0.5 text-xs font-semibold text-[#8a611e]">
                          {range}
                        </span>
                      ) : null}
                    </div>
                    {epoch.description ? (
                      <p className="mt-2 text-sm leading-relaxed text-osap-muted">{epoch.description}</p>
                    ) : null}
                  </div>

                  <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-osap-border pt-3 text-xs">
                    <span className="text-osap-muted">
                      {epoch.works_count != null
                        ? `${epoch.works_count.toLocaleString("es-ES")} obras`
                        : "Catálogo disponible"}
                    </span>
                    <div className="flex items-center gap-3 font-semibold">
                      <Link
                        to={`/obras?epoch=${epoch.id}`}
                        className="text-osap-accent hover:underline"
                      >
                        Ver obras →
                      </Link>
                      <Link
                        to={`/composers?epoch=${epoch.id}`}
                        className="text-osap-muted hover:text-osap-accent hover:underline"
                      >
                        Compositores →
                      </Link>
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </Envelope>
    </div>
  );
}
