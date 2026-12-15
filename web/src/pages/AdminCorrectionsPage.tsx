import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { apiClient } from "../api/ApiClient";
import type { CorrectionRequestRead } from "../api/types";
import { Spinner } from "../components/Spinner";

type FilterMode = "pending" | "resolved" | "all";
const FILTER_STORAGE_KEY = "osap.admin.corrections.filter";

function readStoredFilter(): FilterMode {
  try {
    const raw = localStorage.getItem(FILTER_STORAGE_KEY);
    if (raw === "pending" || raw === "resolved" || raw === "all") return raw;
  } catch {
    // ignore storage errors
  }
  return "pending";
}

function isPendingStatus(status: string | undefined | null): boolean {
  const st = String(status ?? "").toLowerCase();
  return st === "pending" || st === "open" || st === "new";
}

export function AdminCorrectionsPage() {
  const [items, setItems] = useState<CorrectionRequestRead[]>([]);
  const [filter, setFilter] = useState<FilterMode>(readStoredFilter);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const changeFilter = (next: FilterMode) => {
    setFilter(next);
    try {
      localStorage.setItem(FILTER_STORAGE_KEY, next);
    } catch {
      // ignore storage errors
    }
  };

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setItems(await apiClient.listCorrections());
      setError(null);
    } catch {
      setError("No se pudieron cargar las solicitudes.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const resolve = async (id: string, action: "review" | "close") => {
    setBusyId(id);
    try {
      await apiClient.resolveCorrection(id, action, "");
      await load();
    } catch {
      setError("No se pudo resolver la solicitud.");
    } finally {
      setBusyId(null);
    }
  };

  const pendingItems = items.filter((c) => isPendingStatus(c.status));
  const resolvedItems = items.filter((c) => !isPendingStatus(c.status));
  const visibleItems =
    filter === "pending" ? pendingItems : filter === "resolved" ? resolvedItems : items;

  if (loading) return <Spinner />;
  return (
    <div className="mx-auto max-w-4xl space-y-4 px-4 py-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold">Solicitudes (contacto / correcciones)</h1>
        <div
          role="tablist"
          aria-label="Filtrar solicitudes por estado"
          className="flex flex-wrap gap-1.5 text-xs"
        >
          {(
            [
              ["pending", "Pendientes", pendingItems.length],
              ["resolved", "Revisadas / cerradas", resolvedItems.length],
              ["all", "Todas", items.length],
            ] as const
          ).map(([mode, label, count]) => {
            const active = filter === mode;
            return (
              <button
                key={mode}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => changeFilter(mode)}
                className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 font-medium transition ${
                  active
                    ? "border-osap-accent bg-osap-accent text-white"
                    : "border-osap-border bg-osap-surface text-osap-ink hover:border-osap-accent"
                }`}
              >
                <span>{label}</span>
                <span
                  className={`rounded-full px-1.5 py-0.5 text-[11px] font-bold ${
                    active ? "bg-white/20 text-white" : "bg-osap-bg text-osap-muted"
                  }`}
                >
                  {count}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {error && <p className="text-sm text-red-700">{error}</p>}

      {visibleItems.length === 0 ? (
        <div className="rounded-lg border border-osap-border bg-osap-surface p-6 text-sm text-osap-muted">
          {filter === "pending"
            ? `No hay solicitudes pendientes. Tienes ${resolvedItems.length} revisadas/cerradas en el histórico.`
            : "No hay solicitudes en esta vista."}
        </div>
      ) : (
        <ul className="divide-y divide-osap-border rounded-lg border border-osap-border bg-white">
          {visibleItems.map((c) => (
            <li key={c.id} className="px-4 py-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-sm">
                  <span className="font-medium">{c.kind}</span>
                  {c.entity_id ? (
                    <span className="ml-2 text-osap-muted">
                      · {c.entity_id}
                      {c.field ? ` (${c.field})` : ""}
                    </span>
                  ) : null}
                  <span
                    className={`ml-2 rounded-full px-2 py-0.5 text-xs ${
                      isPendingStatus(c.status) ? "bg-amber-100 text-amber-900" : "bg-emerald-100 text-emerald-900"
                    }`}
                  >
                    {c.status}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-xs text-osap-muted">{c.id}</span>
                  {c.entity_id && c.kind === "composer" ? (
                    <Link
                      to={`/admin/composers/${encodeURIComponent(c.entity_id)}`}
                      className="rounded border border-osap-accent/40 bg-osap-accent-soft/50 px-2 py-1 text-xs font-medium text-osap-accent hover:bg-osap-accent-soft"
                    >
                      Abrir ficha →
                    </Link>
                  ) : c.entity_id && c.kind === "work" ? (
                    <Link
                      to={`/obras/${encodeURIComponent(c.entity_id)}`}
                      className="rounded border border-osap-accent/40 bg-osap-accent-soft/50 px-2 py-1 text-xs font-medium text-osap-accent hover:bg-osap-accent-soft"
                    >
                      Abrir obra →
                    </Link>
                  ) : null}
                  {isPendingStatus(c.status) && (
                    <>
                      <button
                        type="button"
                        disabled={busyId === c.id}
                        onClick={() => void resolve(c.id, "review")}
                        className="rounded border border-osap-border px-2 py-1 text-xs hover:bg-osap-surface"
                      >
                        Revisada
                      </button>
                      <button
                        type="button"
                        disabled={busyId === c.id}
                        onClick={() => void resolve(c.id, "close")}
                        className="rounded border border-osap-border px-2 py-1 text-xs hover:bg-osap-surface"
                      >
                        Cerrar
                      </button>
                    </>
                  )}
                </div>
              </div>
              <p className="mt-1 text-sm">{c.message}</p>
              {c.proposed_value ? (() => {
                try {
                  const proposed = JSON.parse(c.proposed_value) as Record<string, string>;
                  const current = c.current_value ? (JSON.parse(c.current_value) as Record<string, string>) : {};
                  if (proposed && typeof proposed === "object" && !Array.isArray(proposed)) {
                    return (
                      <table className="mt-2 w-full border-collapse text-xs">
                        <thead>
                          <tr className="border-b border-osap-border text-left text-osap-muted">
                            <th className="py-1 pr-3">Campo</th>
                            <th className="py-1 pr-3">Actual</th>
                            <th className="py-1">Propuesto</th>
                          </tr>
                        </thead>
                        <tbody>
                          {Object.entries(proposed).map(([k, v]) => (
                            <tr key={k} className="border-b border-osap-border/60">
                              <td className="py-1 pr-3 font-medium">{k}</td>
                              <td className="py-1 pr-3 text-osap-muted">{current[k] || "—"}</td>
                              <td className="py-1 font-medium text-emerald-800">{v || "—"}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    );
                  }
                } catch {
                  // fallback a texto plano
                }
                return <p className="text-sm text-osap-muted">Propuesta: {c.proposed_value}</p>;
              })() : null}
              <p className="mt-1 text-xs text-osap-muted">
                Solicitante: {c.requested_by_name || c.requested_by_email || c.requested_by || "—"} ·{" "}
                {c.created_at}
              </p>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
