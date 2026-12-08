import { useEffect, useMemo } from "react";
import { Link } from "react-router-dom";
import type { Instrument, InstrumentCategory } from "../api/types";
import { Envelope } from "../components/Envelope";
import { PageHero } from "../components/PageHero";
import { useI18n } from "../i18n/I18n";
import { ssrClassification } from "../ssr/classification";
import { useInstrumentCategories, useInstruments } from "../state/classification";

export function InstrumentsPage() {
  const { t } = useI18n();
  const instruments = useInstruments();
  const categories = useInstrumentCategories();
  const ssrInstruments = ssrClassification("instruments");
  const ssrCategories = ssrClassification("instrumentCategories");

  useEffect(() => {
    void instruments.list();
    void categories.list();
  }, [instruments.list, categories.list]);

  const grupos = useMemo(() => {
    const categoryItems = categories.data ?? ssrCategories ?? [];
    const byId = new Map<number, InstrumentCategory>(categoryItems.map((c) => [c.id, c]));
    const rootOf = (id: number): InstrumentCategory | undefined => {
      let current = byId.get(id);
      while (current?.parent_id != null) {
        const parent = byId.get(current.parent_id);
        if (!parent) break;
        current = parent;
      }
      return current;
    };
    const map = new Map<string, { sort: number; items: Instrument[] }>();
    for (const instrument of instruments.data ?? ssrInstruments ?? []) {
      if ((instrument.works_count ?? 0) <= 0) continue;
      const root = rootOf(instrument.category_id);
      const key = root?.name ?? t("instruments.other");
      const entry = map.get(key) ?? { sort: root?.sort ?? 999, items: [] };
      entry.items.push(instrument);
      map.set(key, entry);
    }
    return [...map.entries()]
      .sort((a, b) => a[1].sort - b[1].sort || a[0].localeCompare(b[0]))
      .map(([name, entry]) => ({
        name,
        items: entry.items.sort((x, y) => x.sort - y.sort || x.name_es.localeCompare(y.name_es)),
      }));
  }, [instruments.data, categories.data, ssrInstruments, ssrCategories, t]);

  const loading = instruments.loading || categories.loading;
  const error = instruments.error ?? categories.error;

  return (
    <div className="space-y-6">
      <PageHero
        eyebrow={t("classification.label")}
        title={t("instruments.title")}
        subtitle={t("instruments.subtitle")}
        pills={["Agrupados por familia instrumental", "Pulsa un instrumento para ver sus partituras"]}
      />

      <Envelope loading={loading} error={error} data={grupos} emptyMessage={t("states.empty")}>
        {(groups) => (
          <div className="space-y-8">
            {groups.map((group) => (
              <section key={group.name}>
                <div className="flex items-baseline justify-between border-b border-osap-border pb-2">
                  <h2 className="text-2xl text-osap-ink">{group.name}</h2>
                  <span className="text-xs text-osap-muted">{group.items.length} instrumentos</span>
                </div>
                <ul className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {group.items.map((instrument) => (
                    <li key={instrument.id}>
                      <Link
                        to={`/obras?instrument=${instrument.id}`}
                        className="group flex items-center justify-between gap-3 rounded-xl border border-osap-border bg-osap-surface px-4 py-3.5 shadow-card transition hover:-translate-y-0.5 hover:border-osap-accent/50"
                      >
                        <div className="min-w-0">
                          <p className="truncate text-sm font-semibold text-osap-ink group-hover:text-osap-accent">
                            {instrument.name_es}
                          </p>
                          {instrument.name_en && instrument.name_en !== instrument.name_es ? (
                            <p className="truncate text-xs text-osap-muted">{instrument.name_en}</p>
                          ) : null}
                        </div>
                        <div className="flex shrink-0 items-center gap-2 text-xs">
                          {instrument.works_count != null && instrument.works_count > 0 ? (
                            <span className="rounded-full bg-osap-accent-soft px-2 py-0.5 font-semibold text-osap-accent">
                              {instrument.works_count.toLocaleString("es-ES")}
                            </span>
                          ) : null}
                          <span className="text-osap-accent transition group-hover:translate-x-0.5">→</span>
                        </div>
                      </Link>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
        )}
      </Envelope>
    </div>
  );
}
