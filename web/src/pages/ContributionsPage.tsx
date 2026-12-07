import { useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { apiClient } from "../api/ApiClient";
import { ApiError } from "../api/errors";
import type { ContributionCreateInput, ContributionRead, ContributionRelationInput } from "../api/types";
import { Spinner } from "../components/Spinner";
import { useAuth } from "../state/auth";

const STATUS_BADGE: Record<string, string> = {
  draft: "bg-slate-100 text-slate-700",
  submitted: "bg-amber-100 text-amber-800",
  in_review: "bg-blue-100 text-blue-800",
  accepted: "bg-emerald-100 text-emerald-800",
  rejected: "bg-red-100 text-red-800",
  withdrawn: "bg-slate-200 text-slate-600",
};

function newBatchKey(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `contrib-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function ContributionsPage() {
  const [searchParams] = useSearchParams();
  const authenticated = useAuth((s) => s.isAuthenticated());
  const [items, setItems] = useState<ContributionRead[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Formulario de nueva aportación (1..N ficheros en un único envío lógico)
  const rawOp = searchParams.get("operation");
  const initialOp: "add_resource" | "add_representation" | "create_work" =
    rawOp === "add_representation" || rawOp === "create_work" ? rawOp : "add_resource";
  const [operation, setOperation] = useState<"add_resource" | "add_representation" | "create_work">(
    initialOp,
  );
  const [targetId, setTargetId] = useState(searchParams.get("target_id") ?? "");
  const [title, setTitle] = useState("");
  const [repType, setRepType] = useState("edition");
  const [license, setLicense] = useState("PD");
  const [declaredSource, setDeclaredSource] = useState("");
  const [composerName, setComposerName] = useState("");
  const [composerPersonId, setComposerPersonId] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const idempotencyKeyRef = useRef<string>(newBatchKey());

  const load = useCallback(async () => {
    if (!authenticated) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const res = await apiClient.listMyContributions(50, 0);
      setItems(res.items);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudieron cargar tus aportaciones.");
    } finally {
      setLoading(false);
    }
  }, [authenticated]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleSubmitNew = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const targetKind = operation === "add_resource" ? "representation" : "work";
      const relations: ContributionRelationInput[] = [
        { relation_kind: "contribution", relation_code: "aportante" },
      ];
      if (composerName.trim() || composerPersonId.trim()) {
        relations.push({
          relation_kind: "musical",
          relation_code: "composer",
          person_id: composerPersonId.trim() || null,
          person_name: composerName.trim() || null,
        });
      }
      const payload: Record<string, unknown> =
        operation === "create_work"
          ? { title: title.trim(), origin: "user", type: repType.trim() || "edition", license: license.trim() || null }
          : operation === "add_representation"
            ? { origin: "user", type: repType.trim() || "edition", license: license.trim() || null }
            : {};

      const input: ContributionCreateInput = {
        operation,
        target_kind: targetKind,
        target_id: operation === "create_work" ? null : targetId.trim() || null,
        declared_source: declaredSource.trim() || null,
        payload,
        relations,
      };

      const created = await apiClient.createContribution(input, idempotencyKeyRef.current);
      for (const file of files) {
        await apiClient.uploadContributionFile(created.id, file);
      }
      if (files.length > 0 || operation !== "add_resource") {
        await apiClient.submitContribution(created.id);
      }
      // Lote completado: rotar la clave de idempotencia para el siguiente envío distinto.
      idempotencyKeyRef.current = newBatchKey();
      setTargetId("");
      setTitle("");
      setDeclaredSource("");
      setComposerName("");
      setComposerPersonId("");
      setFiles([]);
      setNotice(`Aportación #${created.id} registrada (${files.length} archivo(s)).`);
      await load();
    } catch (err) {
      if (err instanceof ApiError) {
        setError(`${err.code}: ${err.message}`);
      } else {
        setError(err instanceof Error ? err.message : "No se pudo registrar la aportación.");
      }
    } finally {
      setBusy(false);
    }
  };

  const handleWithdraw = async (id: number) => {
    setBusy(true);
    setError(null);
    try {
      await apiClient.withdrawContribution(id);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo retirar la aportación.");
    } finally {
      setBusy(false);
    }
  };

  if (!authenticated) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-10">
        <h1 className="text-2xl font-semibold">Mis aportaciones</h1>
        <p className="mt-2 text-sm text-osap-muted">Inicia sesión para aportar partituras y seguir su revisión.</p>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-4xl space-y-6 px-4 py-8">
      <div>
        <h1 className="text-2xl font-semibold">Mis aportaciones</h1>
        <p className="mt-1 text-sm text-osap-muted">
          Una aportación agrupa todos los archivos de un mismo envío (p. ej. partitura general + particellas) bajo un único ciclo de revisión.
        </p>
      </div>

      {error && <p className="rounded border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p>}
      {notice && <p className="rounded border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{notice}</p>}

      <form onSubmit={(e) => void handleSubmitNew(e)} className="space-y-4 rounded-lg border border-osap-border bg-white p-4">
        <h2 className="text-base font-semibold">Nueva aportación</h2>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="text-sm">
            <span className="block font-medium">Operación</span>
            <select
              value={operation}
              onChange={(e) => setOperation(e.target.value as typeof operation)}
              className="mt-1 w-full rounded border border-osap-border px-2.5 py-1.5 text-sm"
            >
              <option value="add_resource">Añadir recurso a representación</option>
              <option value="add_representation">Añadir representación a obra</option>
              <option value="create_work">Crear nueva obra</option>
            </select>
          </label>

          {operation !== "create_work" ? (
            <label className="text-sm">
              <span className="block font-medium">
                {operation === "add_resource" ? "ID de representación" : "ID de obra"}
              </span>
              <input
                type="text"
                required
                value={targetId}
                onChange={(e) => setTargetId(e.target.value)}
                placeholder={operation === "add_resource" ? "Ej. 12345" : "Ej. 67890"}
                className="mt-1 w-full rounded border border-osap-border px-2.5 py-1.5 text-sm"
              />
            </label>
          ) : (
            <label className="text-sm">
              <span className="block font-medium">Título de la obra</span>
              <input
                type="text"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Ej. Ave Verum Corpus"
                className="mt-1 w-full rounded border border-osap-border px-2.5 py-1.5 text-sm"
              />
            </label>
          )}

          {operation !== "add_resource" && (
            <>
              <label className="text-sm">
                <span className="block font-medium">Tipo de representación</span>
                <input
                  type="text"
                  value={repType}
                  onChange={(e) => setRepType(e.target.value)}
                  className="mt-1 w-full rounded border border-osap-border px-2.5 py-1.5 text-sm"
                />
              </label>
              <label className="text-sm">
                <span className="block font-medium">Licencia</span>
                <input
                  type="text"
                  value={license}
                  onChange={(e) => setLicense(e.target.value)}
                  className="mt-1 w-full rounded border border-osap-border px-2.5 py-1.5 text-sm"
                />
              </label>
            </>
          )}

          <label className="text-sm">
            <span className="block font-medium">Compositor declarado (opcional)</span>
            <input
              type="text"
              value={composerName}
              onChange={(e) => setComposerName(e.target.value)}
              placeholder="Si no conoces el ID, escribe el nombre tal cual"
              className="mt-1 w-full rounded border border-osap-border px-2.5 py-1.5 text-sm"
            />
          </label>

          <label className="text-sm">
            <span className="block font-medium">ID de persona en catálogo (opcional)</span>
            <input
              type="text"
              value={composerPersonId}
              onChange={(e) => setComposerPersonId(e.target.value)}
              placeholder="UUID si ya existe (si se omite, queda pendiente de resolver)"
              className="mt-1 w-full rounded border border-osap-border px-2.5 py-1.5 text-sm"
            />
          </label>
        </div>

        <label className="block text-sm">
          <span className="block font-medium">Fuente declarada (opcional)</span>
          <input
            type="text"
            value={declaredSource}
            onChange={(e) => setDeclaredSource(e.target.value)}
            placeholder="URL, archivo personal, edición impresa…"
            className="mt-1 w-full rounded border border-osap-border px-2.5 py-1.5 text-sm"
          />
        </label>

        <label className="block text-sm">
          <span className="block font-medium">Archivos del lote (1..N: PDF, MusicXML, MXL, MIDI…)</span>
          <input
            type="file"
            multiple
            onChange={(e) => setFiles(Array.from(e.target.files ?? []))}
            className="mt-1 block w-full text-sm"
          />
          {files.length > 0 && (
            <span className="mt-1 block text-xs text-osap-muted">
              Seleccionados: {files.map((f) => f.name).join(", ")}
            </span>
          )}
        </label>

        <button
          type="submit"
          disabled={busy}
          className="rounded bg-osap-accent px-4 py-2 text-sm font-medium text-white hover:opacity-90 disabled:opacity-50"
        >
          {busy ? "Enviando…" : "Crear y enviar aportación"}
        </button>
      </form>

      {loading ? (
        <Spinner />
      ) : items.length === 0 ? (
        <p className="text-sm text-osap-muted">Todavía no has enviado ninguna aportación.</p>
      ) : (
        <ul className="divide-y divide-osap-border rounded-lg border border-osap-border bg-white">
          {items.map((c) => (
            <li key={c.id} className="space-y-2 px-4 py-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <span className="font-semibold">#{c.id}</span>
                  <span>{c.operation}</span>
                  {c.target_id && <span className="text-osap-muted">→ {c.target_kind}:{c.target_id}</span>}
                  <span className={`rounded-full px-2 py-0.5 text-xs ${STATUS_BADGE[c.status] ?? "bg-slate-100"}`}>
                    {c.status}
                  </span>
                </div>
                {["draft", "submitted", "in_review"].includes(c.status) && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleWithdraw(c.id)}
                    className="rounded border border-osap-border px-2 py-1 text-xs hover:bg-osap-surface"
                  >
                    Retirar
                  </button>
                )}
              </div>

              {c.artifacts.length > 0 && (
                <div className="text-xs text-osap-muted">
                  Artefactos ({c.artifacts.length}):{" "}
                  {c.artifacts.map((a) => `#${a.file_id} (${a.kind ?? "file"}${a.sha256 ? ` · ${a.sha256.slice(0, 8)}` : ""})`).join(", ")}
                </div>
              )}

              {c.relations.length > 0 && (
                <div className="flex flex-wrap gap-1.5 text-xs">
                  {c.relations.map((r) => (
                    <span key={r.id} className="rounded border border-osap-border bg-osap-surface px-2 py-0.5">
                      {r.relation_code}: {r.person_name || r.person_id || "—"} · {r.validation_status}
                      {r.person_resolution_status === "needs_person_resolution" ? " · pendiente identificar persona" : ""}
                    </span>
                  ))}
                </div>
              )}

              {c.review_note && <p className="text-xs text-osap-muted">Nota revisión: {c.review_note}</p>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
