import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { apiClient } from "../api/ApiClient";
import type { RepresentationInfo, SearchResultItem, WorkDetail, WorkInfo } from "../api/types";
import { Spinner } from "./Spinner";
import { VideosLink } from "./VideosLink";
import { WorkDetailTabs } from "./WorkDetailTabs";
import { useI18n } from "../i18n/I18n";

export interface WorksListWork {
  work: SearchResultItem["work"];
  score: number;
  items: SearchResultItem[];
}

function allRepresentations(work: WorksListWork): RepresentationInfo[] {
  return work.items[0]?.representations ?? work.items.map((i) => i.representation);
}

// Los ids de representación del índice son `idx-<idObra>-<proveedor>-…`; de ahí sale el
// id estable de la ficha pública (`index-<idObra>`). Es la única correspondencia fiable
// entre un resultado de búsqueda (`work-<hash>`) y la ficha HTML.
function indexWorkIdFromRepresentations(reps: RepresentationInfo[]): string | null {
  for (const rep of reps) {
    const match = /^idx-([A-Za-z0-9_]+)-/.exec(rep.id ?? "");
    if (match) return `index-${match[1]}`;
  }
  return null;
}

function stars(score: number): string {
  const filled = Math.max(1, Math.min(5, Math.round(score * 5)));
  return "★".repeat(filled) + "☆".repeat(5 - filled);
}

export function groupWorks(results: SearchResultItem[]): WorksListWork[] {
  const byWork = new Map<string, WorksListWork>();
  for (const item of results) {
    const key = item.work.work_id;
    const existing = byWork.get(key);
    if (existing) {
      existing.items.push(item);
      existing.score = Math.max(existing.score, item.score);
    } else {
      byWork.set(key, { work: item.work, score: item.score, items: [item] });
    }
  }
  return [...byWork.values()].sort((a, b) => b.score - a.score);
}

function toWorkInfo(w: WorksListWork, d: WorkDetail): WorkInfo {
  return {
    work_id: String(w.work.work_id ?? d.work.id ?? ""),
    title: d.work.title ?? w.work.title ?? "",
    composer: d.work.composer ?? w.work.composer ?? null,
    catalogue: d.work.catalogue ?? w.work.catalogue ?? null,
  };
}

export function toRepresentations(d: WorkDetail): RepresentationInfo[] {
  // IMPORTANTE: el `id` de estas reps es el `file_id` del storage (numérico). NO se puede
  // fabricar un `idx-<work>-…`: los ids de osap-storage y los del índice son SECUENCIAS
  // DISTINTAS, y el mismo número apunta a obras diferentes (p. ej. storage 134764 = Myers
  // vs índice 134764 = "Space Between" → servía el fichero equivocado). El backend resuelve
  // los ids numéricos contra el storage.
  return (d.resources ?? []).map((r, i): RepresentationInfo => {
    const format = r.format ?? "unknown";
    return {
      id: String(r.file_id ?? i),
      provider: "omr",
      format,
      confidence: 1,
      url: r.url ?? undefined,
      available: r.available ?? Boolean(r.url ?? r.file_id != null),
      title: d.work.title ?? undefined,
    };
  });
}

function mergeRepresentations(
  base: RepresentationInfo[],
  extra: RepresentationInfo[]
): RepresentationInfo[] {
  const seen = new Set(base.map((r) => r.id));
  const seenUrls = new Set(base.map((r) => r.url).filter(Boolean) as string[]);
  return [
    ...base,
    ...extra.filter((r) => !seen.has(r.id) && !(r.url && seenUrls.has(r.url))),
  ];
}

export function WorksListModule({
  works,
  fallbackWorks,
  fichaIdFor,
}: {
  works: WorksListWork[];
  fallbackWorks?: Array<{
    work_id: string | number;
    title: string | null;
    catalogue?: string | null;
    representations?: number;
    providers?: number;
  }>;
  /** Devuelve el id `index-*` de la ficha pública, o null si no hay correspondencia. */
  fichaIdFor?: (workId: string, title: string) => string | null;
}) {
  const { t } = useI18n();
  const [openId, setOpenId] = useState<string | null>(null);
  const [openDetail, setOpenDetail] = useState<WorkDetail | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);

  const toggleWork = useCallback((workId: string) => {
    setOpenId((prev) => (prev === workId ? null : workId));
  }, []);

  useEffect(() => {
    if (openId === null) return;
    let cancelled = false;
    setLoadingDetail(true);
    setOpenDetail(null);
    apiClient
      .getWork(openId)
      .then((d) => {
        if (!cancelled) setOpenDetail(d);
      })
      .catch(() => {
        if (!cancelled) setOpenDetail(null);
      })
      .finally(() => {
        if (!cancelled) setLoadingDetail(false);
      });
    return () => {
      cancelled = true;
    };
  }, [openId]);

  return (
    <ul className="divide-y divide-osap-border">
      {works.map((w) => {
        const reps = allRepresentations(w);
        const providers = new Set(reps.map((r) => r.provider));
        const isOpen = openId === String(w.work.work_id);
        const rawId = String(w.work.work_id);
        const fichaId =
          fichaIdFor?.(rawId, w.work.title) ??
          (rawId.startsWith("index-") ? rawId : indexWorkIdFromRepresentations(reps));
        return (
          <li key={w.work.work_id} className="py-1">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => toggleWork(String(w.work.work_id))}
                className="flex flex-1 items-center justify-between rounded px-1 py-2 text-left hover:bg-osap-accent-soft"
              >
                <span>
                  <span className="text-osap-accent">{stars(w.score)}</span>{" "}
                  <span className="font-display">
                    {w.work.composer ? `${w.work.composer} — ` : ""}
                    {w.work.title}
                  </span>
                </span>
                <span className="flex items-center gap-2">
                  <span className="text-xs text-osap-muted">
                    {t("work.repsProviders").replace("{n}", String(reps.length)).replace("{p}", String(providers.size))}
                  </span>
                  <span className="text-osap-muted">{isOpen ? "▲" : "▼"}</span>
                </span>
              </button>
              {fichaId ? (
                <Link
                  to={`/obras/${encodeURIComponent(fichaId)}`}
                  className="shrink-0 rounded border border-osap-border px-2 py-1 text-xs font-medium text-osap-accent hover:bg-osap-accent-soft"
                >
                  Ficha
                </Link>
              ) : null}
              <VideosLink
                workId={fichaId ?? rawId}
                title={w.work.title}
                composer={w.work.composer}
                variant="compact"
              />
            </div>
            {isOpen ? (
              <div className="mb-2 overflow-hidden rounded bg-osap-surface">
                {loadingDetail ? (
                  <div className="p-4">
                    <Spinner label={t("states.loading")} />
                  </div>
                ) : openDetail ? (
                  <WorkDetailTabs
                    work={toWorkInfo(w, openDetail)}
                    representations={mergeRepresentations(reps, toRepresentations(openDetail))}
                    score={w.score}
                    evidence={w.items[0]?.evidence}
                    allowWorkCorrections
                  />
                ) : (
                  <WorkDetailTabs
                    work={w.work as WorkInfo}
                    representations={reps}
                    score={w.score}
                    evidence={w.items[0]?.evidence}
                    allowWorkCorrections
                  />
                )}
              </div>
            ) : null}
          </li>
        );
      })}
      {fallbackWorks && fallbackWorks.length > 0 && works.length === 0 ? (
        fallbackWorks.map((w) => {
          const rawId = String(w.work_id);
          const fichaId =
            fichaIdFor?.(rawId, w.title ?? "") ??
            (rawId.startsWith("index-") ? rawId : null);
          return (
          <li key={w.work_id} className="py-1">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => toggleWork(String(w.work_id))}
                className="flex flex-1 items-center justify-between rounded px-1 py-2 text-left text-sm hover:bg-osap-accent-soft"
              >
                <span className="font-display">
                  {w.title}
                  {w.catalogue ? <span className="ml-2 text-xs text-osap-muted">{w.catalogue}</span> : null}
                  {w.representations != null ? (
                    <span className="ml-2 text-xs text-osap-muted">
                      {w.representations} reps · {w.providers ?? 0} proveedores
                    </span>
                  ) : null}
                </span>
                <span className="text-osap-muted">{openId === String(w.work_id) ? "▲" : "▼"}</span>
              </button>
              {fichaId ? (
                <Link
                  to={`/obras/${encodeURIComponent(fichaId)}`}
                  className="shrink-0 rounded border border-osap-border px-2 py-1 text-xs font-medium text-osap-accent hover:bg-osap-accent-soft"
                >
                  Ficha
                </Link>
              ) : null}
              <VideosLink
                workId={fichaId ?? rawId}
                title={w.title}
                variant="compact"
              />
            </div>
            {openId === String(w.work_id) ? (
              <div className="mb-2 overflow-hidden rounded bg-osap-surface">
                {loadingDetail ? (
                  <div className="p-4">
                    <Spinner label={t("states.loading")} />
                  </div>
                ) : openDetail ? (
                  <WorkDetailTabs
                    work={toWorkInfo(
                      { work: { work_id: String(w.work_id), title: w.title ?? "" } as WorksListWork["work"], score: 1, items: [] },
                      openDetail,
                    )}
                    representations={toRepresentations(openDetail)}
                    score={1}
                    allowWorkCorrections
                  />
                ) : null}
              </div>
            ) : null}
          </li>
          );
        })
      ) : null}
    </ul>
  );
}
