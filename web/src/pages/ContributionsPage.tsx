import { useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { apiClient } from "../api/ApiClient";
import { ApiError } from "../api/errors";
import type {
  ComposerSummary,
  ContributionCreateInput,
  ContributionRead,
  ContributionRelationInput,
  Epoch,
  Genre,
  WorkSearchItem,
} from "../api/types";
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

type AttributionKind = "composer" | "anonymous" | "traditional" | "unknown";

const ATTRIBUTION_OPTIONS: readonly { value: AttributionKind; label: string; displayName: string }[] = [
  { value: "composer", label: "Compositor", displayName: "" },
  { value: "anonymous", label: "Anónimo", displayName: "Anónimo" },
  { value: "traditional", label: "Tradicional / Popular", displayName: "Tradicional" },
  { value: "unknown", label: "Desconocido", displayName: "Desconocido" },
];

const FIELD_LABEL_CLS = "block text-xs font-semibold uppercase tracking-wide text-osap-ink";
const FIELD_INPUT_CLS =
  "mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-normal normal-case tracking-normal text-slate-900 shadow-sm focus:border-osap-accent focus:outline-none focus:ring-2 focus:ring-osap-accent/20";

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

  // Paso 1: Compositor o atribución (sin pedir nunca UUID al usuario)
  const [attribution, setAttribution] = useState<AttributionKind>("composer");
  const [composerQuery, setComposerQuery] = useState("");
  const [composerResults, setComposerResults] = useState<ComposerSummary[]>([]);
  const [composerSearching, setComposerSearching] = useState(false);
  const [selectedComposer, setSelectedComposer] = useState<ComposerSummary | null>(null);

  // Paso 2: Obra + autodetección automática obra nueva ↔ recurso de obra existente
  const prefillTargetId = searchParams.get("target_id") ?? "";
  const prefillTitle = searchParams.get("title") ?? "";
  const [workQuery, setWorkQuery] = useState(prefillTitle);
  const [workResults, setWorkResults] = useState<WorkSearchItem[]>([]);
  const [workSearching, setWorkSearching] = useState(false);
  const [selectedWork, setSelectedWork] = useState<{
    id: string;
    title: string;
    composer?: string | null;
    representations?: number | null;
  } | null>(
    prefillTargetId
      ? { id: prefillTargetId, title: prefillTitle || `Obra ${prefillTargetId}` }
      : null,
  );
  const [confirmedNewWork, setConfirmedNewWork] = useState(false);

  // Paso 3: Ficheros y metadatos de la edición/recurso
  const [repType, setRepType] = useState("edition");
  const [rightsDeclaration, setRightsDeclaration] = useState("");
  const [license, setLicense] = useState("PD");
  const [declaredSource, setDeclaredSource] = useState("");
  const [files, setFiles] = useState<File[]>([]);

  // Campos opcionales de ficha (cuando la obra o el compositor son nuevos)
  const [epochs, setEpochs] = useState<Epoch[]>([]);
  const [genres, setGenres] = useState<Genre[]>([]);
  const [workYear, setWorkYear] = useState("");
  const [workCatalogue, setWorkCatalogue] = useState("");
  const [workKey, setWorkKey] = useState("");
  const [workEpochId, setWorkEpochId] = useState("");
  const [workGenreId, setWorkGenreId] = useState("");
  const [workDescription, setWorkDescription] = useState("");
  const [composerBirthYear, setComposerBirthYear] = useState("");
  const [composerDeathYear, setComposerDeathYear] = useState("");
  const [composerNationality, setComposerNationality] = useState("");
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

  useEffect(() => {
    void Promise.all([
      apiClient.getEpochs().catch(() => [] as Epoch[]),
      apiClient.getGenres().catch(() => [] as Genre[]),
    ]).then(([ep, gn]) => {
      setEpochs(ep);
      setGenres(gn);
    });
  }, []);

  // Búsqueda en vivo de compositores
  useEffect(() => {
    if (attribution !== "composer" || selectedComposer) {
      setComposerResults([]);
      return;
    }
    const q = composerQuery.trim();
    if (q.length < 2) {
      setComposerResults([]);
      return;
    }
    let cancelled = false;
    setComposerSearching(true);
    const timer = setTimeout(() => {
      void apiClient
        .getComposers(q, 8, 0)
        .then((res) => {
          if (!cancelled) setComposerResults(res.items);
        })
        .catch(() => {
          if (!cancelled) setComposerResults([]);
        })
        .finally(() => {
          if (!cancelled) setComposerSearching(false);
        });
    }, 280);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [attribution, composerQuery, selectedComposer]);

  // Búsqueda en vivo de obras para autodetectar si ya existe en el catálogo
  useEffect(() => {
    if (selectedWork) {
      setWorkResults([]);
      return;
    }
    const q = workQuery.trim();
    if (q.length < 2) {
      setWorkResults([]);
      return;
    }
    let cancelled = false;
    setWorkSearching(true);
    const timer = setTimeout(() => {
      const combined = selectedComposer
        ? `${q} ${selectedComposer.name.split(" ").slice(-1)[0]}`
        : q;
      void apiClient
        .searchWorksCatalog({ q: combined, limit: 8 })
        .then((res) => {
          if (!cancelled) setWorkResults(res.items);
        })
        .catch(() => {
          if (!cancelled) setWorkResults([]);
        })
        .finally(() => {
          if (!cancelled) setWorkSearching(false);
        });
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [workQuery, selectedWork, selectedComposer]);

  // Clasificación automática: si seleccionó obra existente → recurso/edición; si no → obra nueva.
  const effectiveOperation: "add_resource" | "create_work" = selectedWork
    ? "add_resource"
    : "create_work";

  const resolvedComposerName =
    attribution === "composer"
      ? selectedComposer?.name ?? composerQuery.trim()
      : ATTRIBUTION_OPTIONS.find((o) => o.value === attribution)?.displayName ?? "";

  const handleSubmitNew = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);

    if (!selectedWork && !workQuery.trim()) {
      setError("Indica el título de la obra o selecciona una obra existente del catálogo.");
      return;
    }
    if (!selectedWork && attribution === "composer" && !resolvedComposerName) {
      setError("Para una obra nueva indica el compositor o elige Anónimo / Tradicional.");
      return;
    }
    if (files.length === 0 && !declaredSource.trim()) {
      setError("Adjunta al menos un archivo (PDF, MusicXML, MIDI…) o indica una fuente declarada.");
      return;
    }

    setBusy(true);
    try {
      const relations: ContributionRelationInput[] = [
        { relation_kind: "contribution", relation_code: "aportante" },
      ];
      if (attribution === "composer" && resolvedComposerName) {
        relations.push({
          relation_kind: "musical",
          relation_code: "composer",
          person_id: selectedComposer?.id ?? null,
          person_name: resolvedComposerName,
        });
      }

      const isNewComposer = attribution === "composer" && !selectedComposer && Boolean(resolvedComposerName);
      const parsedWorkYear = workYear.trim() ? Number(workYear.trim()) : null;
      const payload: Record<string, unknown> =
        effectiveOperation === "create_work"
          ? {
              title: workQuery.trim(),
              origin: "user",
              attribution: attribution === "composer" ? null : attribution,
              type: repType.trim() || "edition",
              resource_kind: repType.trim() || "edition",
              rights_declaration: rightsDeclaration,
              license: license.trim() || null,
              year: parsedWorkYear && Number.isFinite(parsedWorkYear) ? parsedWorkYear : null,
              catalogue: workCatalogue.trim() || null,
              musical_key: workKey.trim() || null,
              epoch_id: workEpochId ? Number(workEpochId) : null,
              genre_id: workGenreId ? Number(workGenreId) : null,
              description: workDescription.trim() || null,
              ...(isNewComposer
                ? {
                    composer_details: {
                      birth_year: composerBirthYear.trim() || null,
                      death_year: composerDeathYear.trim() || null,
                      nationality: composerNationality.trim() || null,
                    },
                  }
                : {}),
            }
          : {
              origin: "user",
              type: repType.trim() || "edition",
              resource_kind: repType.trim() || "edition",
              rights_declaration: rightsDeclaration,
              license: license.trim() || null,
            };

      const input: ContributionCreateInput = {
        operation: effectiveOperation,
        target_kind: "work",
        target_id: selectedWork ? selectedWork.id : null,
        declared_source: declaredSource.trim() || null,
        payload,
        relations,
      };

      const created = await apiClient.createContribution(input, idempotencyKeyRef.current);
      for (const file of files) {
        await apiClient.uploadContributionFile(created.id, file);
      }
      await apiClient.submitContribution(created.id);

      idempotencyKeyRef.current = newBatchKey();
      setSelectedWork(null);
      setConfirmedNewWork(false);
      setWorkQuery("");
      setSelectedComposer(null);
      setComposerQuery("");
      setAttribution("composer");
      setDeclaredSource("");
      setWorkYear("");
      setWorkCatalogue("");
      setWorkKey("");
      setWorkEpochId("");
      setWorkGenreId("");
      setWorkDescription("");
      setComposerBirthYear("");
      setComposerDeathYear("");
      setComposerNationality("");
      setFiles([]);
      setNotice(
        effectiveOperation === "create_work"
          ? `Aportación #${created.id} enviada como obra nueva. Queda pendiente de revisión.`
          : `Aportación #${created.id} enviada como recurso para la obra existente. Queda pendiente de revisión.`,
      );
      await load();
    } catch (err) {
      if (err instanceof ApiError && err.code === "DUPLICATE_FILE") {
        setError("Ese archivo ya estaba subido en esta aportación (mismo SHA-256).");
      } else {
        setError(err instanceof Error ? err.message : "No se pudo enviar la aportación.");
      }
    } finally {
      setBusy(false);
    }
  };

  const handleWithdraw = async (id: number) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await apiClient.withdrawContribution(id);
      setNotice(`Aportación #${id} retirada.`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo retirar la aportación.");
    } finally {
      setBusy(false);
    }
  };

  if (!authenticated) {
    return (
      <div className="mx-auto max-w-3xl space-y-3 py-6">
        <h1 className="text-2xl font-semibold">Mis aportaciones</h1>
        <p className="text-sm text-osap-muted">Inicia sesión para enviar y consultar tus aportaciones al catálogo.</p>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-4xl space-y-6 py-4">
      <header className="space-y-1">
        <p className="text-xs font-semibold uppercase tracking-widest text-osap-accent">Participar</p>
        <h1 className="text-2xl font-semibold text-osap-ink">Mis aportaciones</h1>
        <p className="text-sm text-osap-muted">
          Aporta una partitura o una obra nueva sin necesidad de conocer ningún identificador: buscamos el compositor y la obra automáticamente y decidimos si se añade como recurso o como obra nueva.
        </p>
      </header>

      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-2.5 text-sm text-red-700">{error}</div>
      )}
      {notice && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-sm text-emerald-800">
          {notice}
        </div>
      )}

      <form onSubmit={handleSubmitNew} className="space-y-5 rounded-2xl border border-osap-border bg-osap-surface p-6 shadow-card">
        {/* Paso 1: Compositor o atribución */}
        <div className="space-y-3">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-base font-semibold text-osap-ink">1. Compositor o atribución</h2>
            <span className="text-xs text-osap-muted">Elige un compositor del catálogo o indica si es anónima / tradicional</span>
          </div>

          <div className="flex flex-wrap gap-2">
            {ATTRIBUTION_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() => {
                  setAttribution(opt.value);
                  if (opt.value !== "composer") {
                    setSelectedComposer(null);
                    setComposerQuery("");
                  }
                }}
                className={`rounded-full border px-3.5 py-1.5 text-xs font-semibold transition ${
                  attribution === opt.value
                    ? "border-osap-accent bg-osap-accent text-white"
                    : "border-slate-300 bg-white text-osap-ink hover:border-osap-accent/60"
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {attribution === "composer" && (
            <div>
              <label className={FIELD_LABEL_CLS} htmlFor="contrib-composer">
                Buscar compositor por nombre
              </label>
              {selectedComposer ? (
                <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-2 text-sm">
                  <span>
                    <strong className="text-emerald-900">{selectedComposer.name}</strong>
                    {selectedComposer.birth_year || selectedComposer.death_year ? (
                      <span className="ml-2 text-xs text-emerald-700">
                        ({selectedComposer.birth_year ?? "?"}–{selectedComposer.death_year ?? "?"})
                      </span>
                    ) : null}
                    <span className="ml-2 rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-medium text-emerald-800">
                      Identificado en el catálogo
                    </span>
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedComposer(null);
                      setComposerQuery("");
                    }}
                    className="text-xs font-semibold text-emerald-900 underline"
                  >
                    Cambiar
                  </button>
                </div>
              ) : (
                <>
                  <input
                    id="contrib-composer"
                    type="text"
                    value={composerQuery}
                    onChange={(e) => setComposerQuery(e.target.value)}
                    placeholder="Escribe el nombre o apellido (ej. Mozart, Bach, Victoria…)"
                    className={FIELD_INPUT_CLS}
                  />
                  {composerSearching && <p className="mt-1 text-xs text-osap-muted">Buscando compositores…</p>}
                  {composerResults.length > 0 && (
                    <ul className="mt-2 divide-y divide-slate-200 rounded-xl border border-slate-300 bg-white shadow-sm">
                      {composerResults.map((c) => (
                        <li key={c.id}>
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedComposer(c);
                              setComposerQuery(c.name);
                              setComposerResults([]);
                            }}
                            className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-sm hover:bg-osap-accent-soft/40"
                          >
                            <span>
                              <strong className="text-osap-ink">{c.name}</strong>
                              {c.birth_year || c.death_year ? (
                                <span className="ml-2 text-xs text-osap-muted">
                                  ({c.birth_year ?? "?"}–{c.death_year ?? "?"})
                                </span>
                              ) : null}
                            </span>
                            <span className="text-xs text-osap-muted">{c.works_count ?? 0} obras</span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                  {!composerSearching && composerQuery.trim().length >= 2 && composerResults.length === 0 && (
                    <div className="mt-2 space-y-2.5 rounded-xl border border-amber-300 bg-amber-50/70 p-3.5">
                      <p className="text-xs font-medium text-amber-900">
                        No aparece en el catálogo: se enviará «{composerQuery.trim()}» como compositor nuevo. Si conoces algún dato adicional (opcional), nos ayudará a completar su ficha:
                      </p>
                      <div className="grid gap-2.5 sm:grid-cols-3">
                        <label className="text-xs">
                          <span className={FIELD_LABEL_CLS}>Año nacimiento</span>
                          <input
                            type="text"
                            value={composerBirthYear}
                            onChange={(e) => setComposerBirthYear(e.target.value)}
                            placeholder="Ej. 1756"
                            className={FIELD_INPUT_CLS}
                          />
                        </label>
                        <label className="text-xs">
                          <span className={FIELD_LABEL_CLS}>Año fallecimiento</span>
                          <input
                            type="text"
                            value={composerDeathYear}
                            onChange={(e) => setComposerDeathYear(e.target.value)}
                            placeholder="Ej. 1791"
                            className={FIELD_INPUT_CLS}
                          />
                        </label>
                        <label className="text-xs">
                          <span className={FIELD_LABEL_CLS}>Nacionalidad</span>
                          <input
                            type="text"
                            value={composerNationality}
                            onChange={(e) => setComposerNationality(e.target.value)}
                            placeholder="Ej. Austriaca, Española…"
                            className={FIELD_INPUT_CLS}
                          />
                        </label>
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>
          )}
        </div>

        <hr className="border-osap-border" />

        {/* Paso 2: Obra + autodetección obra nueva ↔ recurso */}
        <div className="space-y-3">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-base font-semibold text-osap-ink">2. Obra</h2>
            <span className="text-xs text-osap-muted">
              Escribe el título: si la obra ya existe podrás seleccionarla para añadirle tu recurso; si no, se creará como obra nueva.
            </span>
          </div>

          {selectedWork ? (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-3 text-sm">
              <div>
                <p className="font-semibold text-emerald-900">
                  Obra existente: {selectedWork.title}
                  {selectedWork.composer ? ` — ${selectedWork.composer}` : ""}
                </p>
                <p className="text-xs text-emerald-800">
                  Se registrará automáticamente como <strong>aportación de recurso/edición</strong> para esta obra.
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setSelectedWork(null);
                  setConfirmedNewWork(false);
                }}
                className="rounded-lg border border-emerald-400 bg-white px-2.5 py-1 text-xs font-semibold text-emerald-900 hover:bg-emerald-100"
              >
                Cambiar obra
              </button>
            </div>
          ) : (
            <div>
              <label className={FIELD_LABEL_CLS} htmlFor="contrib-work">
                Título de la obra
              </label>
              <input
                id="contrib-work"
                type="text"
                value={workQuery}
                onChange={(e) => {
                  setWorkQuery(e.target.value);
                  setConfirmedNewWork(false);
                }}
                placeholder="Ej. Ave Verum Corpus, Misa en Si menor, Cantata…"
                className={FIELD_INPUT_CLS}
              />
              {workSearching && <p className="mt-1 text-xs text-osap-muted">Buscando obras parecidas en el catálogo…</p>}
              {workResults.length > 0 && !confirmedNewWork && (
                <div className="mt-2 rounded-xl border border-slate-300 bg-white p-2 shadow-sm">
                  <p className="px-2 pb-1.5 text-xs font-semibold text-osap-ink">
                    Obras parecidas ya existentes — pulsa la tuya si estás aportando un recurso para ella:
                  </p>
                  <ul className="divide-y divide-slate-200">
                    {workResults.map((w) => (
                      <li key={w.id}>
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedWork({
                              id: w.public_id || `index-${w.id}`,
                              title: w.title,
                              composer: w.composer,
                              representations: w.representations,
                            });
                            setWorkQuery(w.title);
                            setWorkResults([]);
                          }}
                          className="flex w-full items-center justify-between gap-2 rounded px-2 py-2 text-left text-sm hover:bg-osap-accent-soft/40"
                        >
                          <span className="min-w-0">
                            <strong className="text-osap-ink">{w.title}</strong>
                            {w.composer ? <span className="ml-2 text-xs text-osap-muted">{w.composer}</span> : null}
                            {w.catalogue ? <span className="ml-2 text-xs text-osap-muted">({w.catalogue})</span> : null}
                          </span>
                          <span className="shrink-0 text-xs text-osap-muted">
                            {w.representations ?? 0} rep.
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                  <div className="mt-2 border-t border-slate-200 px-2 pt-2">
                    <button
                      type="button"
                      onClick={() => setConfirmedNewWork(true)}
                      className="text-xs font-semibold text-osap-accent hover:underline"
                    >
                      Ninguna de estas coincide — es una obra nueva
                    </button>
                  </div>
                </div>
              )}

              {workQuery.trim().length >= 2 && (confirmedNewWork || (!workSearching && workResults.length === 0)) && (
                <div className="mt-2 space-y-3 rounded-xl border border-amber-300 bg-amber-50/70 p-4">
                  <p className="text-xs text-amber-900">
                    Se registrará automáticamente como <strong>obra nueva</strong>: «{workQuery.trim()}»
                    {resolvedComposerName ? ` (${resolvedComposerName})` : ""}. Rellena lo que conozcas de la ficha (todos los campos son opcionales):
                  </p>
                  <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                    <label className="text-xs">
                      <span className={FIELD_LABEL_CLS}>Época</span>
                      <select
                        value={workEpochId}
                        onChange={(e) => setWorkEpochId(e.target.value)}
                        className={FIELD_INPUT_CLS}
                      >
                        <option value="">— Sin especificar —</option>
                        {epochs.map((ep) => (
                          <option key={ep.id} value={String(ep.id)}>
                            {ep.title}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="text-xs">
                      <span className={FIELD_LABEL_CLS}>Género</span>
                      <select
                        value={workGenreId}
                        onChange={(e) => setWorkGenreId(e.target.value)}
                        className={FIELD_INPUT_CLS}
                      >
                        <option value="">— Sin especificar —</option>
                        {genres.map((g) => (
                          <option key={g.id} value={String(g.id)}>
                            {g.name}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="text-xs">
                      <span className={FIELD_LABEL_CLS}>Año de composición</span>
                      <input
                        type="text"
                        value={workYear}
                        onChange={(e) => setWorkYear(e.target.value)}
                        placeholder="Ej. 1791"
                        className={FIELD_INPUT_CLS}
                      />
                    </label>
                    <label className="text-xs">
                      <span className={FIELD_LABEL_CLS}>Catálogo (Op. / BWV / KV)</span>
                      <input
                        type="text"
                        value={workCatalogue}
                        onChange={(e) => setWorkCatalogue(e.target.value)}
                        placeholder="Ej. K. 618, Op. 42"
                        className={FIELD_INPUT_CLS}
                      />
                    </label>
                    <label className="text-xs">
                      <span className={FIELD_LABEL_CLS}>Tonalidad</span>
                      <input
                        type="text"
                        value={workKey}
                        onChange={(e) => setWorkKey(e.target.value)}
                        placeholder="Ej. Re mayor, Mi bemol mayor"
                        className={FIELD_INPUT_CLS}
                      />
                    </label>
                  </div>
                  <label className="block text-xs">
                    <span className={FIELD_LABEL_CLS}>Descripción o notas sobre la obra</span>
                    <textarea
                      rows={2}
                      value={workDescription}
                      onChange={(e) => setWorkDescription(e.target.value)}
                      placeholder="Breve contexto, formación original, texto litúrgico…"
                      className={FIELD_INPUT_CLS}
                    />
                  </label>
                </div>
              )}
            </div>
          )}
        </div>

        <hr className="border-osap-border" />

        {/* Paso 3: Recurso, tipo, licencia y fuente */}
        <div className="space-y-3">
          <h2 className="text-base font-semibold text-osap-ink">3. Archivos y datos de la edición</h2>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="text-sm">
              <span className={FIELD_LABEL_CLS}>Tipo de edición</span>
              <select value={repType} onChange={(e) => setRepType(e.target.value)} className={FIELD_INPUT_CLS}>
                <option value="edition">Edición moderna / partitura</option>
                <option value="score">Partitura general</option>
                <option value="arrangement">Arreglo</option>
                <option value="transcription">Transcripción</option>
                <option value="adaptation">Adaptación</option>
                <option value="parts">Particellas</option>
              </select>
            </label>
            <label className="text-sm">
              <span className={FIELD_LABEL_CLS}>Licencia</span>
              <select value={license} onChange={(e) => setLicense(e.target.value)} className={FIELD_INPUT_CLS}>
                <option value="PD">Dominio público (PD)</option>
                <option value="CC0">CC0 (sin derechos reservados)</option>
                <option value="CC-BY">CC-BY (atribución)</option>
                <option value="CC-BY-SA">CC-BY-SA (compartir igual)</option>
              </select>
            </label>
          </div>

          <label className="block text-sm">
            <span className={FIELD_LABEL_CLS}>Declaración de derechos y procedencia</span>
            <select
              value={rightsDeclaration}
              onChange={(e) => setRightsDeclaration(e.target.value)}
              className={FIELD_INPUT_CLS}
            >
              <option value="">— Selecciona la procedencia y derechos —</option>
              <option value="public_domain">Obra de dominio público</option>
              <option value="own_creation">Creación propia</option>
              <option value="licensed">Material bajo licencia abierta identificada</option>
              <option value="authorized_by_holder">Material con autorización del titular</option>
              <option value="external_source">Material procedente de fuente externa</option>
              <option value="unknown_pending">Derechos desconocidos o pendientes de comprobar</option>
            </select>
          </label>

          <label className="block text-sm">
            <span className={FIELD_LABEL_CLS}>Fuente declarada (opcional)</span>
            <input
              type="text"
              value={declaredSource}
              onChange={(e) => setDeclaredSource(e.target.value)}
              placeholder="URL, archivo personal, edición impresa…"
              className={FIELD_INPUT_CLS}
            />
          </label>

          <label className="block text-sm">
            <span className={FIELD_LABEL_CLS}>Archivos del lote (PDF, MusicXML, MXL, MIDI…)</span>
            <input
              type="file"
              multiple
              onChange={(e) => setFiles(Array.from(e.target.files ?? []))}
              className="mt-1.5 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
            />
            {files.length > 0 && (
              <span className="mt-1 block text-xs text-osap-muted">
                Seleccionados: {files.map((f) => f.name).join(", ")}
              </span>
            )}
          </label>
        </div>

        <button
          type="submit"
          disabled={busy}
          className="rounded-lg bg-osap-accent px-5 py-2.5 text-sm font-semibold text-white shadow-sm hover:opacity-95 disabled:opacity-50"
        >
          {busy
            ? "Enviando…"
            : effectiveOperation === "create_work"
              ? "Enviar aportación de obra nueva"
              : "Enviar recurso para esta obra"}
        </button>
      </form>

      <section className="space-y-2">
        <h2 className="text-lg font-semibold text-osap-ink">Historial de mis aportaciones</h2>
        {loading ? (
          <Spinner />
        ) : items.length === 0 ? (
          <p className="text-sm text-osap-muted">Todavía no has enviado ninguna aportación.</p>
        ) : (
          <ul className="divide-y divide-osap-border rounded-xl border border-osap-border bg-white">
            {items.map((c) => (
              <li key={c.id} className="space-y-2 px-4 py-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2 text-sm">
                    <span className="font-semibold">#{c.id}</span>
                    <span>
                      {c.operation === "create_work"
                        ? "Obra nueva"
                        : c.operation === "add_resource" || c.operation === "add_representation"
                          ? "Recurso / edición"
                          : c.operation}
                    </span>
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
                    {c.artifacts
                      .map((a) => `#${a.file_id} (${a.kind ?? "file"}${a.sha256 ? ` · ${a.sha256.slice(0, 8)}` : ""})`)
                      .join(", ")}
                  </div>
                )}

                {c.relations.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 text-xs">
                    {c.relations.map((r) => (
                      <span key={r.id} className="rounded border border-osap-border bg-osap-surface px-2 py-0.5">
                        {r.relation_code}: {r.person_name || r.person_id || "—"} · {r.validation_status}
                        {r.person_resolution_status === "needs_person_resolution"
                          ? " · pendiente identificar persona"
                          : ""}
                      </span>
                    ))}
                  </div>
                )}

                {c.review_note && <p className="text-xs text-osap-muted">Nota revisión: {c.review_note}</p>}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
