import { useCallback, useEffect, useState } from "react";
import { apiClient } from "../api/ApiClient";
import { ApiError } from "../api/errors";
import type { ComposerSummary, ContributionRead } from "../api/types";
import { Spinner } from "../components/Spinner";

const STATUS_BADGE: Record<string, string> = {
  draft: "bg-slate-100 text-slate-700",
  submitted: "bg-amber-100 text-amber-800",
  in_review: "bg-blue-100 text-blue-800",
  changes_requested: "bg-orange-100 text-orange-800",
  accepted: "bg-emerald-100 text-emerald-800",
  rejected: "bg-red-100 text-red-800",
  withdrawn: "bg-slate-200 text-slate-600",
};

export function AdminContributionsPage() {
  const [items, setItems] = useState<ContributionRead[]>([]);
  const [statusFilter, setStatusFilter] = useState<string>("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [notes, setNotes] = useState<Record<number, string>>({});
  const [personIds, setPersonIds] = useState<Record<number, string>>({});
  const [personMatches, setPersonMatches] = useState<Record<number, ComposerSummary[]>>({});

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiClient.listAdminContributions(statusFilter || undefined, 50, 0);
      setItems(res.items);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudieron cargar las aportaciones.");
    } finally {
      setLoading(false);
    }
  }, [statusFilter]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleReview = async (id: number, action: "in_review" | "request_changes" | "accept" | "reject") => {
    setBusyKey(`c-${id}`);
    setError(null);
    try {
      await apiClient.reviewAdminContribution(id, action, notes[id] ?? "");
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? `${err.code}: ${err.message}` : "Error al revisar la aportación.");
    } finally {
      setBusyKey(null);
    }
  };

  const handleReviewRelation = async (
    contributionId: number,
    relationId: number,
    action: "accept" | "reject",
  ) => {
    setBusyKey(`r-${relationId}`);
    setError(null);
    try {
      const pid = (personIds[relationId] ?? "").trim() || undefined;
      await apiClient.reviewAdminContributionRelation(contributionId, relationId, action, "", pid);
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? `${err.code}: ${err.message}` : "Error al validar la relación.");
    } finally {
      setBusyKey(null);
    }
  };

  const searchPerson = async (relationId: number, query: string) => {
    const term = query.trim();
    if (!term) return;
    try {
      const res = await apiClient.getComposers(term, 6, 0);
      setPersonMatches((prev) => ({ ...prev, [relationId]: res.items }));
    } catch {
      setPersonMatches((prev) => ({ ...prev, [relationId]: [] }));
    }
  };

  return (
    <div className="mx-auto max-w-5xl space-y-4 px-4 py-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Cola de aportaciones</h1>
          <p className="text-sm text-osap-muted">
            La aceptación materializa los recursos en OSAP. Las relaciones musicales sin resolver requieren vincular un <code>person_id</code> antes de aceptarse.
          </p>
        </div>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="rounded border border-osap-border bg-white px-3 py-1.5 text-sm"
        >
          <option value="">Pendientes (submitted + in_review)</option>
          <option value="submitted">submitted</option>
          <option value="in_review">in_review</option>
          <option value="accepted">accepted</option>
          <option value="rejected">rejected</option>
          <option value="withdrawn">withdrawn</option>
          <option value="draft">draft</option>
        </select>
      </div>

      {error && <p className="rounded border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p>}

      {loading ? (
        <Spinner />
      ) : items.length === 0 ? (
        <p className="text-sm text-osap-muted">No hay aportaciones en este filtro.</p>
      ) : (
        <ul className="space-y-4">
          {items.map((c) => (
            <li key={c.id} className="space-y-3 rounded-lg border border-osap-border bg-white p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <span className="font-semibold">Aportación #{c.id}</span>
                  <span className="rounded bg-osap-surface px-2 py-0.5 text-xs">{c.operation}</span>
                  {c.target_id && <span className="text-osap-muted">{c.target_kind}:{c.target_id}</span>}
                  <span className={`rounded-full px-2 py-0.5 text-xs ${STATUS_BADGE[c.status] ?? "bg-slate-100"}`}>
                    {c.status}
                  </span>
                </div>
                <span className="text-xs text-osap-muted">
                  actor: {c.actor_user_id} · {c.created_at}
                </span>
              </div>

              <div className="flex flex-wrap gap-3 text-xs text-osap-muted">
                {c.rights_declaration && (
                  <span>
                    Derechos: <strong className="text-osap-ink">{c.rights_declaration}</strong>
                  </span>
                )}
                {c.resource_kind && (
                  <span>
                    Recurso: <strong className="text-osap-ink">{c.resource_kind}</strong>
                  </span>
                )}
                {c.declared_source && <span>Fuente: {c.declared_source}</span>}
              </div>

              <div className="text-xs">
                <span className="font-medium">Ficheros activos a materializar ({c.artifacts.length}): </span>
                {c.artifacts.length === 0
                  ? "Ninguno"
                  : c.artifacts
                      .map((a) => `#${a.file_id} (${a.kind ?? "file"}${a.sha256 ? ` · sha256:${a.sha256.slice(0, 10)}` : ""})`)
                      .join(", ")}
              </div>

              {c.relations.length > 0 && (
                <div className="space-y-2 rounded border border-osap-border bg-osap-surface/40 p-3">
                  <p className="text-xs font-semibold uppercase tracking-wide text-osap-muted">
                    Relaciones declaradas (eje independiente)
                  </p>
                  {c.relations.map((r) => {
                    const needsResolution = r.person_resolution_status === "needs_person_resolution";
                    return (
                      <div key={r.id} className="space-y-1.5 rounded border border-osap-border bg-white p-2.5 text-xs">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-medium">
                              {r.relation_kind}/{r.relation_code}
                            </span>
                            <span>{r.person_name || "—"}</span>
                            {r.person_id && <code className="rounded bg-slate-100 px-1">{r.person_id}</code>}
                            <span className="rounded-full bg-slate-100 px-2 py-0.5">{r.validation_status}</span>
                            {needsResolution && (
                              <span className="rounded-full bg-amber-100 px-2 py-0.5 font-medium text-amber-900">
                                needs_person_resolution
                              </span>
                            )}
                          </div>
                          {r.validation_status === "pending" && (
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                disabled={busyKey === `r-${r.id}`}
                                onClick={() => void handleReviewRelation(c.id, r.id, "accept")}
                                className="rounded bg-emerald-600 px-2 py-1 text-white hover:opacity-90 disabled:opacity-50"
                              >
                                Validar
                              </button>
                              <button
                                type="button"
                                disabled={busyKey === `r-${r.id}`}
                                onClick={() => void handleReviewRelation(c.id, r.id, "reject")}
                                className="rounded border border-red-300 px-2 py-1 text-red-700 hover:bg-red-50 disabled:opacity-50"
                              >
                                Rechazar
                              </button>
                            </div>
                          )}
                        </div>

                        {needsResolution && r.validation_status === "pending" && (
                          <div className="flex flex-wrap items-center gap-2 pt-1">
                            <input
                              type="text"
                              value={personIds[r.id] ?? ""}
                              onChange={(e) => setPersonIds((p) => ({ ...p, [r.id]: e.target.value }))}
                              placeholder="Vincular person_id (UUID)…"
                              className="w-64 rounded border border-osap-border px-2 py-1 text-xs"
                            />
                            {r.person_name && (
                              <button
                                type="button"
                                onClick={() => void searchPerson(r.id, r.person_name ?? "")}
                                className="rounded border border-osap-border px-2 py-1 hover:bg-osap-surface"
                              >
                                Buscar «{r.person_name}»
                              </button>
                            )}
                            {(personMatches[r.id] ?? []).length > 0 && (
                              <div className="flex w-full flex-wrap gap-1 pt-1">
                                {(personMatches[r.id] ?? []).map((m) => (
                                  <button
                                    key={m.id}
                                    type="button"
                                    onClick={() => setPersonIds((p) => ({ ...p, [r.id]: m.id }))}
                                    className="rounded border border-osap-accent/40 bg-osap-accent/5 px-2 py-0.5 text-[11px] hover:bg-osap-accent/15"
                                  >
                                    {m.name} ({m.id.slice(0, 8)}…)
                                  </button>
                                ))}
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              {(c.status === "submitted" || c.status === "in_review") && (
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <input
                    type="text"
                    value={notes[c.id] ?? ""}
                    onChange={(e) => setNotes((p) => ({ ...p, [c.id]: e.target.value }))}
                    placeholder="Nota de revisión (opcional)…"
                    className="flex-1 rounded border border-osap-border px-2.5 py-1.5 text-xs"
                  />
                  {c.status === "submitted" && (
                    <button
                      type="button"
                      disabled={busyKey === `c-${c.id}`}
                      onClick={() => void handleReview(c.id, "in_review")}
                      className="rounded border border-blue-300 bg-blue-50 px-3 py-1.5 text-xs font-medium text-blue-800 hover:bg-blue-100"
                    >
                      Pasar a revisión
                    </button>
                  )}
                  {c.status === "in_review" && (
                    <>
                      <button
                        type="button"
                        disabled={busyKey === `c-${c.id}`}
                        onClick={() => void handleReview(c.id, "accept")}
                        className="rounded bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:opacity-90"
                      >
                        Aceptar y materializar
                      </button>
                      <button
                        type="button"
                        disabled={busyKey === `c-${c.id}`}
                        onClick={() => void handleReview(c.id, "request_changes")}
                        className="rounded border border-orange-300 bg-orange-50 px-3 py-1.5 text-xs font-medium text-orange-800 hover:bg-orange-100"
                      >
                        Pedir cambios
                      </button>
                      <button
                        type="button"
                        disabled={busyKey === `c-${c.id}`}
                        onClick={() => void handleReview(c.id, "reject")}
                        className="rounded border border-red-300 px-3 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50"
                      >
                        Rechazar
                      </button>
                    </>
                  )}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
