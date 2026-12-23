import { useEffect, useState } from "react";
import { useStudioI18n, type StudioKey } from "../i18n/studioTranslations";
import { useAuth } from "../state/auth";

export interface CreativeTemplate {
  id: string;
  label: string;
  voices_count: number;
  description: string;
  parts: string[];
}

export interface CreativeDiagnosis {
  title: string;
  detected_key: string;
  time_signature: string;
  measures_count: number;
  parts_count: number;
  parts: Array<{
    index: number;
    name: string;
    notes_count: number;
    lyrics_count: number;
    min_pitch: string | null;
    max_pitch: string | null;
  }>;
  has_lyrics: boolean;
  lyrics_count: number;
  sections: Array<{
    index: number;
    name: string;
    role: string;
    start_measure: number;
    end_measure: number;
  }>;
}

export interface CreativeProposal {
  variant_id: string;
  label: string;
  short: string;
  description: string;
  template_id: string;
  template_label: string;
  voices_count: number;
  movement_level: string;
  detected_key: string;
  measures_count: number;
  parts_count: number;
  parts: string[];
  filename: string;
  job_id?: string;
  view_token?: string;
  section_plan: Array<{
    section: string;
    measures: string;
    texture: string;
    leader: string;
  }>;
  ergonomics: {
    ergonomics_score: number;
    comfort_pct: number;
    awkward_leaps: number;
    voice_crossings: number;
    review_measures: number[];
  };
}

interface CreativeArrangerPanelProps {
  activeJobId: string;
  activeFilename: string;
  activeViewToken?: string;
  onOpenProposalInStudio: (proposal: CreativeProposal, tab: "files" | "audio") => void;
  onOpenMuseEncore: (jobId: string, viewToken?: string) => void;
  onDownloadProposal: (jobId: string, filename: string, viewToken?: string) => void;
  onProposalsCreated?: (proposals: CreativeProposal[]) => void;
}

const DEFAULT_TEMPLATES: CreativeTemplate[] = [
  { id: "unison_octaves", label: "Unísono / Octavas", voices_count: 2, description: "Máxima claridad textual en octavas cómodas.", parts: ["Voces agudas", "Voces graves"] },
  { id: "2v_sa", label: "2 voces (S + C)", voices_count: 2, description: "Dúo de voces iguales.", parts: ["Soprano", "Contralto"] },
  { id: "2v_sb", label: "2 voces mixtas", voices_count: 2, description: "Agudas + Graves.", parts: ["Soprano", "Barítono"] },
  { id: "3v_ssa", label: "3 voces (SSA)", voices_count: 3, description: "Voces blancas / femeninas.", parts: ["Soprano I", "Soprano II", "Contralto"] },
  { id: "3v_sab", label: "3 voces (SAB)", voices_count: 3, description: "Coro mixto práctico a 3 cuerdas.", parts: ["Soprano", "Contralto", "Barítono"] },
  { id: "4v_satb", label: "4 voces (SATB)", voices_count: 4, description: "Plantilla coral mixta estándar.", parts: ["Soprano", "Contralto", "Tenor", "Bajo"] },
  { id: "4v_ttbb", label: "4 voces (TTBB)", voices_count: 4, description: "Coro de voces graves.", parts: ["Tenor I", "Tenor II", "Barítono", "Bajo"] },
  { id: "5v_ssatb", label: "5 voces divisi (SSATB)", voices_count: 5, description: "SATB con Soprano dividida.", parts: ["Soprano I", "Soprano II", "Contralto", "Tenor", "Bajo"] },
  { id: "6v_ssattb", label: "6 voces divisi (SSATTB)", voices_count: 6, description: "Divisi en Soprano y Tenor.", parts: ["Soprano I", "Soprano II", "Contralto", "Tenor I", "Tenor II", "Bajo"] },
];

const MOVEMENT_OPTIONS: ReadonlyArray<{ id: string; labelKey: StudioKey; hintKey: StudioKey }> = [
  { id: "sobrio", labelKey: "creative.movSobrio", hintKey: "creative.movSobrioHint" },
  { id: "dinamico", labelKey: "creative.movDinamico", hintKey: "creative.movDinamicoHint" },
  { id: "contrapuntistico", labelKey: "creative.movContra", hintKey: "creative.movContraHint" },
];

const VARIANT_OPTIONS: ReadonlyArray<{ id: string; labelKey: StudioKey; hintKey: StudioKey }> = [
  { id: "bloque_limpio", labelKey: "creative.varBloque", hintKey: "creative.varBloqueHint" },
  { id: "antifonal", labelKey: "creative.varAntifonal", hintKey: "creative.varAntifonalHint" },
  { id: "rotatoria_colchon", labelKey: "creative.varRotatoria", hintKey: "creative.varRotatoriaHint" },
  { id: "contramelodia_imitacion", labelKey: "creative.varContra", hintKey: "creative.varContraHint" },
  { id: "ostinato_ritmico", labelKey: "creative.varOstinato", hintKey: "creative.varOstinatoHint" },
];

export function CreativeArrangerPanel({
  activeJobId,
  activeFilename,
  activeViewToken,
  onOpenProposalInStudio,
  onOpenMuseEncore,
  onDownloadProposal,
  onProposalsCreated,
}: CreativeArrangerPanelProps) {
  const { st } = useStudioI18n();
  const token = useAuth((s) => s.accessToken);
  const [templates, setTemplates] = useState<CreativeTemplate[]>(DEFAULT_TEMPLATES);
  const [diagnosis, setDiagnosis] = useState<CreativeDiagnosis | null>(null);
  const [diagLoading, setDiagLoading] = useState(false);

  const [templateId, setTemplateId] = useState("4v_satb");
  const [movementLevel, setMovementLevel] = useState<string>("dinamico");
  const [transpose, setTranspose] = useState<number>(0);
  const [selectedVariants, setSelectedVariants] = useState<string[]>([
    "bloque_limpio",
    "antifonal",
    "rotatoria_colchon",
    "contramelodia_imitacion",
    "ostinato_ritmico",
  ]);

  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [proposals, setProposals] = useState<CreativeProposal[]>([]);
  const [bundleChecked, setBundleChecked] = useState<Record<string, boolean>>({});
  const [bundling, setBundling] = useState(false);
  const [previewUrlByJob, setPreviewUrlByJob] = useState<Record<string, string>>({});
  const [previewLoadingJob, setPreviewLoadingJob] = useState<string | null>(null);
  const [statusByJob, setStatusByJob] = useState<Record<string, string>>({});

  // Cargar opciones del motor (fallback a DEFAULT_TEMPLATES)
  useEffect(() => {
    fetch("/api/v1/omr/arrange/creative/options")
      .then((r) => (r.ok ? r.json() : null))
      .then((env) => {
        const list = env?.data?.templates;
        if (Array.isArray(list) && list.length > 0) {
          setTemplates(list as CreativeTemplate[]);
        }
      })
      .catch(() => {});
  }, []);

  // Paso 1: diagnóstico automático al cambiar la partitura activa
  useEffect(() => {
    if (!activeJobId) return;
    let cancelled = false;
    setDiagLoading(true);
    setDiagnosis(null);
    setProposals([]);
    setError(null);

    const fd = new FormData();
    fd.append("job_id", activeJobId);
    if (activeViewToken) fd.append("view_token", activeViewToken);
    const headers: Record<string, string> = {};
    if (token) headers.Authorization = `Bearer ${token}`;

    fetch("/api/v1/omr/arrange/creative/diagnose", {
      method: "POST",
      headers,
      body: fd,
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((env) => {
        if (!cancelled && env?.success && env.data) {
          setDiagnosis(env.data as CreativeDiagnosis);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setDiagLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [activeJobId, activeViewToken, token]);

  const toggleVariant = (id: string) => {
    setSelectedVariants((prev) => {
      if (prev.includes(id)) {
        return prev.length > 1 ? prev.filter((v) => v !== id) : prev;
      }
      return [...prev, id];
    });
  };

  const handleGenerate = async () => {
    setGenerating(true);
    setError(null);
    try {
      const fd = new FormData();
      fd.append("job_id", activeJobId);
      if (activeViewToken) fd.append("view_token", activeViewToken);
      fd.append("template_id", templateId);
      fd.append("movement_level", movementLevel);
      fd.append("transpose_semitones", String(transpose));
      fd.append("variants", selectedVariants.join(","));

      const headers: Record<string, string> = {};
      if (token) headers.Authorization = `Bearer ${token}`;

      const res = await fetch("/api/v1/omr/arrange/creative/proposals", {
        method: "POST",
        headers,
        body: fd,
      });
      const env = await res.json();
      if (!res.ok || !env?.success) {
        throw new Error(env?.error?.message || "No se pudieron generar las propuestas.");
      }
      const list = (env.data?.proposals ?? []) as CreativeProposal[];
      if (env.data?.diagnosis) {
        setDiagnosis(env.data.diagnosis as CreativeDiagnosis);
      }
      setProposals(list);
      const checked: Record<string, boolean> = {};
      const stMap: Record<string, string> = {};
      for (const p of list) {
        if (p.job_id) {
          checked[p.job_id] = true;
          stMap[p.job_id] = "borrador";
        }
      }
      setBundleChecked(checked);
      setStatusByJob(stMap);
      onProposalsCreated?.(list);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Error generando propuestas.");
    } finally {
      setGenerating(false);
    }
  };

  const handlePreviewAudio = async (prop: CreativeProposal) => {
    if (!prop.job_id) return;
    if (previewUrlByJob[prop.job_id]) return;
    setPreviewLoadingJob(prop.job_id);
    try {
      const params = new URLSearchParams({ voice: "all", mode: "synth" });
      if (prop.view_token) params.set("token", prop.view_token);
      const headers: Record<string, string> = {};
      if (token) headers.Authorization = `Bearer ${token}`;
      const r = await fetch(
        `/api/v1/omr/jobs/${encodeURIComponent(prop.job_id)}/audio?${params.toString()}`,
        { headers },
      );
      if (!r.ok) throw new Error("No se pudo generar el audio de preescucha.");
      const blob = await r.blob();
      const url = URL.createObjectURL(blob);
      setPreviewUrlByJob((prev) => ({ ...prev, [prop.job_id!]: url }));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Error en preescucha.");
    } finally {
      setPreviewLoadingJob(null);
    }
  };

  const handleStatusChange = async (jobId: string, nextStatus: string, label: string) => {
    setStatusByJob((prev) => ({ ...prev, [jobId]: nextStatus }));
    try {
      const headers: Record<string, string> = { "Content-Type": "application/json" };
      if (token) headers.Authorization = `Bearer ${token}`;
      await fetch(`/api/v1/omr/jobs/${encodeURIComponent(jobId)}/note`, {
        method: "PATCH",
        headers,
        body: JSON.stringify({ note: `[${nextStatus.toUpperCase()}] ${label}` }),
      });
    } catch {
      // silencioso
    }
  };

  const handleDownloadBundle = async () => {
    const ids = Object.entries(bundleChecked)
      .filter(([, on]) => on)
      .map(([id]) => id);
    if (ids.length === 0) return;
    setBundling(true);
    try {
      const headers: Record<string, string> = { "Content-Type": "application/json" };
      if (token) headers.Authorization = `Bearer ${token}`;
      const viewTokens: Record<string, string> = {};
      for (const p of proposals) {
        if (p.job_id && p.view_token) viewTokens[p.job_id] = p.view_token;
      }
      const r = await fetch("/api/v1/omr/arrange/creative/bundle", {
        method: "POST",
        headers,
        body: JSON.stringify({ job_ids: ids, view_tokens: viewTokens }),
      });
      if (!r.ok) throw new Error("No se pudo empaquetar las propuestas.");
      const blob = await r.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${activeFilename.replace(/\.[^.]+$/, "")}_${templateId}_propuestas.zip`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Error descargando el paquete.");
    } finally {
      setBundling(false);
    }
  };

  const selectedCount = Object.values(bundleChecked).filter(Boolean).length;
  const activeTemplate = templates.find((t) => t.id === templateId);

  return (
    <div className="space-y-4 text-xs">
      {/* PASO 1: Diagnóstico automático */}
      <div className="rounded-lg border border-osap-border bg-osap-bg/60 p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="font-semibold text-osap-ink">
            {st("creative.step1", { file: activeFilename })}
          </span>
          {diagLoading ? (
            <span className="text-[11px] text-osap-muted">{st("creative.analyzing")}</span>
          ) : diagnosis ? (
            <span className="text-[11px] text-osap-muted">
              <strong>{diagnosis.detected_key}</strong> · {diagnosis.time_signature} ·{" "}
              {diagnosis.measures_count} {st("creative.measures")} · {diagnosis.parts_count}{" "}
              {diagnosis.parts_count === 1 ? st("creative.part") : st("creative.parts")} ·{" "}
              {diagnosis.has_lyrics ? st("creative.syllables", { n: diagnosis.lyrics_count }) : st("creative.noLyrics")}
            </span>
          ) : null}
        </div>
        {diagnosis ? (
          <div className="mt-2 space-y-1.5">
            <div className="flex flex-wrap gap-1.5">
              {diagnosis.parts.map((p) => (
                <span
                  key={p.index}
                  className="rounded border border-osap-border bg-osap-surface px-2 py-0.5 text-[11px]"
                >
                  <strong>{p.name}</strong>
                  {p.min_pitch && p.max_pitch ? ` (${p.min_pitch}–${p.max_pitch})` : ""}
                  {p.lyrics_count > 0 ? ` · ${st("creative.lyricsTag")}` : ""}
                </span>
              ))}
            </div>
            {diagnosis.sections.length > 0 ? (
              <div className="flex flex-wrap items-center gap-1 text-[11px] text-osap-muted">
                <span>{st("creative.detectedScript")}</span>
                {diagnosis.sections.map((s) => (
                  <span
                    key={s.index}
                    className="rounded-full bg-osap-accent-soft/50 px-2 py-0.5 text-osap-ink"
                  >
                    {s.name} (cc. {s.start_measure}–{s.end_measure})
                  </span>
                ))}
              </div>
            ) : null}
          </div>
        ) : null}
      </div>

      {/* PASO 2: Parámetros mínimos */}
      <div className="space-y-3 rounded-lg border border-osap-border bg-osap-surface p-3">
        <div className="font-semibold text-osap-ink">
          {st("creative.step2")}
        </div>

        {/* Selector de número de voces / plantilla */}
        <div>
          <span className="block text-[11px] font-medium text-osap-muted">
            {st("creative.howManyVoices")}
          </span>
          <div className="mt-1.5 grid gap-1.5 sm:grid-cols-3">
            {templates.map((tpl) => {
              const active = tpl.id === templateId;
              return (
                <button
                  key={tpl.id}
                  type="button"
                  onClick={() => setTemplateId(tpl.id)}
                  className={`rounded-lg border px-2.5 py-2 text-left transition ${
                    active
                      ? "border-osap-accent bg-osap-accent-soft/40 text-osap-ink"
                      : "border-osap-border bg-osap-bg text-osap-muted hover:border-osap-accent/60 hover:text-osap-ink"
                  }`}
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className="font-semibold text-osap-ink">{tpl.label}</span>
                    <span className="rounded bg-osap-border/60 px-1.5 py-0.5 text-[10px] font-semibold text-osap-ink">
                      {tpl.voices_count}v
                    </span>
                  </div>
                  <div className="mt-0.5 truncate text-[10px]">{tpl.parts.join(" · ")}</div>
                </button>
              );
            })}
          </div>
          {activeTemplate ? (
            <p className="mt-1 text-[11px] text-osap-muted">{activeTemplate.description}</p>
          ) : null}
        </div>

        {/* Nivel de movimiento + transposición */}
        <div className="grid gap-3 sm:grid-cols-3">
          <div className="sm:col-span-2">
            <span className="block text-[11px] font-medium text-osap-muted">
              {st("creative.movementLevel")}
            </span>
            <div className="mt-1 grid grid-cols-3 gap-1.5">
              {MOVEMENT_OPTIONS.map((m) => {
                const active = m.id === movementLevel;
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setMovementLevel(m.id)}
                    className={`rounded-md border px-2 py-1.5 text-left ${
                      active
                        ? "border-osap-accent bg-osap-accent text-white"
                        : "border-osap-border bg-osap-bg text-osap-ink hover:border-osap-accent/60"
                    }`}
                  >
                    <div className="font-semibold">{st(m.labelKey)}</div>
                    <div className={`text-[10px] ${active ? "text-white/85" : "text-osap-muted"}`}>
                      {st(m.hintKey)}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-medium text-osap-muted" htmlFor="creative-transpose">
              {st("creative.transpose")}
            </label>
            <select
              id="creative-transpose"
              value={transpose}
              onChange={(e) => setTranspose(Number(e.target.value))}
              className="mt-1 block w-full rounded-md border border-osap-border bg-osap-bg px-2.5 py-1.5 text-xs text-osap-ink"
            >
              {[-6, -5, -4, -3, -2, -1, 0, 1, 2, 3, 4, 5, 6].map((v) => (
                <option key={v} value={v}>
                  {v === 0 ? st("creative.transposeOriginal") : st("creative.semitones", { v: v > 0 ? `+${v}` : v })}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Variantes creativas a generar */}
        <div>
          <span className="block text-[11px] font-medium text-osap-muted">
            {st("creative.proposalsToGen", { n: selectedVariants.length })}
          </span>
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            {VARIANT_OPTIONS.map((v) => {
              const checked = selectedVariants.includes(v.id);
              return (
                <label
                  key={v.id}
                  className={`flex cursor-pointer items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] transition ${
                    checked
                      ? "border-osap-accent bg-osap-accent-soft/40 font-medium text-osap-ink"
                      : "border-osap-border bg-osap-bg text-osap-muted"
                  }`}
                  title={st(v.hintKey)}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => toggleVariant(v.id)}
                  />
                  {st(v.labelKey)}
                </label>
              );
            })}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3 pt-1">
          <button
            type="button"
            disabled={generating}
            onClick={() => void handleGenerate()}
            className="rounded-lg bg-osap-accent px-4 py-2 text-xs font-semibold text-white hover:opacity-95 disabled:opacity-60"
          >
            {generating
              ? st("creative.generating", { n: selectedVariants.length })
              : st("creative.generateBtn", { n: selectedVariants.length })}
          </button>
          <span className="text-[11px] text-osap-muted">
            {st("creative.generateHint")}
          </span>
        </div>
      </div>

      {error ? (
        <p className="rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-red-700">{error}</p>
      ) : null}

      {/* PASO 3: Galería de propuestas comparables */}
      {proposals.length > 0 ? (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold text-osap-ink">
              {st("creative.step3", { n: proposals.length })}
            </span>
            <button
              type="button"
              disabled={selectedCount === 0 || bundling}
              onClick={() => void handleDownloadBundle()}
              className="rounded-md bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"
            >
              {bundling
                ? st("creative.bundling")
                : st("creative.downloadBundle", { n: selectedCount })}
            </button>
          </div>

          <div className="grid gap-3 md:grid-cols-2">
            {proposals.map((prop) => {
              const jid = prop.job_id;
              const score = prop.ergonomics.ergonomics_score;
              const scoreClass =
                score >= 85
                  ? "bg-emerald-100 text-emerald-800"
                  : score >= 70
                    ? "bg-amber-100 text-amber-800"
                    : "bg-red-100 text-red-800";
              const audioUrl = jid ? previewUrlByJob[jid] : undefined;

              return (
                <article
                  key={prop.variant_id}
                  className="flex flex-col justify-between space-y-2.5 rounded-lg border border-osap-border bg-osap-surface p-3"
                >
                  <div className="space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <label className="flex cursor-pointer items-start gap-2">
                        {jid ? (
                          <input
                            type="checkbox"
                            className="mt-0.5"
                            checked={Boolean(bundleChecked[jid])}
                            onChange={(e) =>
                              setBundleChecked((prev) => ({ ...prev, [jid]: e.target.checked }))
                            }
                          />
                        ) : null}
                        <div>
                          <div className="font-semibold text-osap-ink">{prop.label}</div>
                          <div className="text-[11px] text-osap-muted">{prop.description}</div>
                        </div>
                      </label>
                      <span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-bold ${scoreClass}`}>
                        {score}/100
                      </span>
                    </div>

                    {/* Ergonomía y compases revisables */}
                    <div className="flex flex-wrap gap-2 text-[11px] text-osap-muted">
                      <span>{st("creative.comfortRange")} <strong>{prop.ergonomics.comfort_pct}%</strong></span>
                      <span>· {prop.parts.join(" / ")}</span>
                      {prop.ergonomics.review_measures.length > 0 ? (
                        <span className="text-amber-700">
                          · {st("creative.reviewBars", { bars: prop.ergonomics.review_measures.join(", ") })}
                        </span>
                      ) : (
                        <span className="text-emerald-700">· {st("creative.noConflictBars")}</span>
                      )}
                    </div>

                    {/* Guion de secciones */}
                    {prop.section_plan.length > 0 ? (
                      <div className="rounded bg-osap-bg/70 px-2 py-1.5 text-[11px]">
                        {prop.section_plan.map((sp, i) => (
                          <div key={i} className="flex justify-between gap-2">
                            <span className="font-medium text-osap-ink">
                              {sp.section} <span className="text-osap-muted">(cc. {sp.measures})</span>
                            </span>
                            <span className="truncate text-osap-muted">
                              {sp.texture} · {sp.leader}
                            </span>
                          </div>
                        ))}
                      </div>
                    ) : null}

                    {/* Reproductor de preescucha rápida */}
                    {audioUrl ? (
                      <audio controls src={audioUrl} className="h-8 w-full" preload="none" />
                    ) : null}
                  </div>

                  {/* Acciones de tarjeta */}
                  {jid ? (
                    <div className="flex flex-wrap items-center justify-between gap-1.5 border-t border-osap-border/60 pt-2">
                      <div className="flex flex-wrap gap-1.5">
                        <button
                          type="button"
                          disabled={previewLoadingJob === jid}
                          onClick={() => void handlePreviewAudio(prop)}
                          className="rounded border border-osap-accent px-2 py-1 text-[11px] font-semibold text-osap-accent hover:bg-osap-accent-soft/40 disabled:opacity-50"
                        >
                          {previewLoadingJob === jid
                            ? st("creative.synthesizing")
                            : audioUrl
                              ? st("creative.audioReady")
                              : st("creative.preview")}
                        </button>
                        <button
                          type="button"
                          onClick={() => onOpenMuseEncore(jid, prop.view_token)}
                          className="rounded border border-osap-border px-2 py-1 text-[11px] font-medium text-osap-ink hover:border-osap-accent"
                        >
                          ✎ MuseEncore
                        </button>
                        <button
                          type="button"
                          onClick={() => onDownloadProposal(jid, prop.filename, prop.view_token)}
                          className="rounded border border-osap-border px-2 py-1 text-[11px] font-medium text-osap-ink hover:border-osap-accent"
                        >
                          ⬇ .musicxml
                        </button>
                        <button
                          type="button"
                          onClick={() => onOpenProposalInStudio(prop, "audio")}
                          className="rounded border border-osap-border px-2 py-1 text-[11px] text-osap-muted hover:text-osap-ink"
                        >
                          {st("creative.openInStudio")}
                        </button>
                      </div>

                      <select
                        aria-label="Estado del arreglo"
                        value={statusByJob[jid] ?? "borrador"}
                        onChange={(e) => void handleStatusChange(jid, e.target.value, prop.label)}
                        className="rounded border border-osap-border bg-osap-bg px-1.5 py-0.5 text-[10px] text-osap-ink"
                      >
                        <option value="borrador">{st("creative.statusDraft")}</option>
                        <option value="en ensayo">{st("creative.statusRehearsal")}</option>
                        <option value="aprobada">{st("creative.statusApproved")}</option>
                      </select>
                    </div>
                  ) : null}
                </article>
              );
            })}
          </div>
        </div>
      ) : null}
    </div>
  );
}
