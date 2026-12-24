// Página "Estudio de partituras" (/convertir-pdf):
// espacio unificado en 2 columnas para convertir PDF → MusicXML (OMR) o cargar un .musicxml/.mxl,
// revisar con Comparador Visual, desplegar repeticiones (Entera), adaptar/transponer (SATB/cámara/orquesta)
// y generar pistas de ensayo coral (FluidSynth), con persistencia local e historial interactivo.

import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { PageHero } from "../components/PageHero";
import { ChorusPublishPanel, getChorusBaseUrl } from "../components/ChorusPublishPanel";
import { CreativeArrangerPanel, type CreativeProposal } from "../components/CreativeArrangerPanel";
import { useStudioI18n } from "../i18n/studioTranslations";
import { useAuth } from "../state/auth";

interface QuotaInfo {
  user_id: string | null;
  is_admin: boolean;
  is_subscriber: boolean;
  unlimited: boolean;
  daily_limit: number;
  used_today: number;
  bonus_credits: number;
  remaining: number;
  allowed: boolean;
  promo_free_until?: string | null;
}

interface OmrStatus {
  service_online: boolean;
  queue_pending: number;
  quota: QuotaInfo;
}

interface EstimateInfo {
  filename: string;
  pages: number;
  estimated_seconds: number;
  estimated_minutes_min: number;
  estimated_minutes_max: number;
  warn_long: boolean;
}

interface OmrJob {
  job_id: string;
  filename: string;
  view_token?: string;
  work_id?: string | null;
  source_kind: string;
  pages_spec: string | null;
  status: "queued" | "running" | "ready" | "failed" | "cancelled";
  pages_total: number;
  pages_done: number;
  estimated_seconds: number;
  summary: {
    source_kind?: string;
    parts?: number;
    parts_count?: number;
    measures?: number;
    measures_per_part?: number;
    rhythm_ok_pct?: number;
    rhythm_accuracy_pct?: number;
    lyrics_count?: number;
    lyrics_attached?: number;
    edited?: boolean;
    saved_private?: boolean;
    deep_study?: {
      recommended: boolean;
      problematic_measures: number;
      problematic_staves: number;
      estimated_seconds: number;
      reason: string;
      applied?: boolean;
      staves_reanalyzed?: number;
      staves_improved?: number;
      octave_fixes?: number;
      rhythm_before?: number;
      rhythm_after?: number;
    };
    visual_verification?: {
      checked_measures?: number;
      suspicious_measures?: number;
      mean_optical_score?: number;
    };
  } | null;
  error: string | null;
  created_at: string;
}

interface ArrangePreset {
  id: string;
  label: string;
  category: "coro" | "camara" | "orquesta" | "teclado";
  description: string;
  parts_preview: string[];
  keep_lyrics: boolean;
}

interface ArrangeResultInfo {
  filename: string;
  presetLabel: string;
  mode: string;
  key: string;
  parts: string;
  measures: string;
  blobUrl?: string;
  adaptedJob?: OmrJob;
}

interface ScoreSvgData {
  layout?: "ribbon" | "pages";
  bpm: number;
  total_s: number;
  pages: string[];
  measures: Array<{ index: number; number: number; start_s: number; end_s: number }>;
}

interface ScoreReviewFinding {
  severity: "error" | "warning" | "suggestion";
  category: "rhythm" | "structure" | "range" | "harmony" | "lyrics";
  measure: number;
  part: string;
  title: string;
  detail: string;
}

interface ConfidenceMeasureCell {
  part_index: number;
  part_name: string;
  measure: number;
  level: "green" | "yellow" | "red";
  optical: "green" | "yellow" | "red" | null;
  optical_score: number | null;
  rhythm: "green" | "yellow" | "red";
  harmonic: "green" | "yellow" | "red";
  reasons: string[];
}

interface QualityReportRow {
  check: string;
  status: "ok" | "warn" | "fail" | "na";
  summary: string;
}

interface ConfidenceMapData {
  parts: Array<{ part_index: number; part_name: string; green: number; yellow: number; red: number }>;
  counts: { green: number; yellow: number; red: number; total: number };
  axes_summary: {
    optical: { green: number; yellow: number; red: number; available: boolean };
    rhythm: { green: number; yellow: number; red: number };
    harmonic: { green: number; yellow: number; red: number };
  };
  measures: ConfidenceMeasureCell[];
  quality_report?: QualityReportRow[];
}

interface ScoreReviewData {
  key: string;
  meter: string;
  bpm: number;
  duration_s: number;
  health_score: number;
  counts: { errors: number; warnings: number; suggestions: number; total: number };
  parts: Array<{ part_index: number; part_name: string; role: string; measures: number; min_note: string; max_note: string }>;
  findings: ScoreReviewFinding[];
}

const LS_RECENT_KEY = "osap_omr_recent_jobs_v2_anon";
const LS_ACTIVE_KEY = "osap_omr_active_job_v2_anon";
const LS_NOTES_KEY = "osap_omr_job_notes_v1";

const CATEGORY_LABELS: Record<string, string> = {
  coro: "Coro",
  camara: "Música de cámara",
  orquesta: "Orquesta",
  teclado: "Teclado",
};

const MODE_LABELS: Record<string, string> = {
  direct_4voice: "Extracción fiel de 4 voces",
  expanded_3v: "Expansión 3→4 voces (conservando las 3 originales)",
  expanded_2v: "Expansión 2→4 voces (conservando el dueto original)",
  extracted: "Armonía extraída del acompañamiento",
  harmonized: "Armonización coral con ritmo armónico y cadencias",
};

const CHORAL_STYLE_OPTIONS = [
  {
    id: "classic",
    label: "Coral clásico",
    hint: "Homofónico · texto en las 4 voces · cadencias V7→I",
  },
  {
    id: "melody_pad",
    label: "Melodía + colchón (mm)",
    hint: "Soprano con letra · C/T/B en acordes largos suaves",
  },
  {
    id: "progressive",
    label: "Dinámico por secciones",
    hint: "Empieza a 2 voces → colchón → Tutti 4 voces al final",
  },
  {
    id: "modal_open",
    label: "Folk / Modal abierto",
    hint: "Pedales en el Bajo · armonía diáfana tradicional/sacra",
  },
] as const;

function authHeaders(token: string | null): Record<string, string> {
  return token ? { Authorization: `Bearer ${token}` } : {};
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function isMusicXmlFilename(name: string): boolean {
  return /\.(musicxml|xml|mxl)$/i.test(name);
}

function stripScoreExt(name: string): string {
  return name.replace(/\.(pdf|jpe?g|png|webp|tiff?|musicxml|xml|mxl)$/i, "") || "partitura";
}

function readLocalJobs(): OmrJob[] {
  try {
    // Limpiar clave heredada compartida entre sesión autenticada y anónima
    localStorage.removeItem("osap_omr_recent_jobs_v1");
    localStorage.removeItem("osap_omr_active_job_v1");
    const raw = localStorage.getItem(LS_RECENT_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as OmrJob[]).slice(0, 15) : [];
  } catch {
    return [];
  }
}

function writeLocalJobs(list: OmrJob[]) {
  try {
    localStorage.setItem(LS_RECENT_KEY, JSON.stringify(list.slice(0, 15)));
  } catch {
    /* ignore */
  }
}

function readLocalActiveId(): string | null {
  try {
    return localStorage.getItem(LS_ACTIVE_KEY);
  } catch {
    return null;
  }
}

function writeLocalActiveId(jobId: string | null) {
  try {
    if (jobId) localStorage.setItem(LS_ACTIVE_KEY, jobId);
    else localStorage.removeItem(LS_ACTIVE_KEY);
  } catch {
    /* ignore */
  }
}

function readLocalNotes(): Record<string, string> {
  try {
    const raw = localStorage.getItem(LS_NOTES_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? (parsed as Record<string, string>) : {};
  } catch {
    return {};
  }
}

function writeLocalNotes(notes: Record<string, string>) {
  try {
    localStorage.setItem(LS_NOTES_KEY, JSON.stringify(notes));
  } catch {
    /* ignore */
  }
}

export function ConvertPdfPage() {
  const [params] = useSearchParams();
  const catalogPdfUrl = params.get("pdf") ?? "";
  const catalogWorkId = params.get("work_id") ?? "";
  const catalogTitle = params.get("title") ?? "";
  const chorusSpaceParam = params.get("chorus_space");
  const chorusGroupParam = params.get("chorus_group");
  const chorusNameParam = params.get("chorus_name");
  const [chorusPublishOpen, setChorusPublishOpen] = useState(false);

  const { st } = useStudioI18n();
  const user = useAuth((s) => s.user);
  const token = useAuth((s) => s.accessToken);
  const authStatus = useAuth((s) => s.status);

  // Modo de origen superior y subpestaña del taller derecho
  const [sourceMode, setSourceMode] = useState<"pdf" | "musicxml">("pdf");
  const [studioTab, setStudioTab] = useState<"files" | "review" | "arrange" | "audio">("files");
  const [dragOver, setDragOver] = useState(false);

  const [status, setStatus] = useState<OmrStatus | null>(null);
  const [jobs, setJobs] = useState<OmrJob[]>(() => readLocalJobs());
  const [activeJob, setActiveJob] = useState<OmrJob | null>(() => {
    const cached = readLocalJobs();
    if (cached.length === 0) return null;
    const savedId = readLocalActiveId();
    return cached.find((j) => j.job_id === savedId) ?? cached[0] ?? null;
  });

  const [file, setFile] = useState<File | null>(null);
  const [estimate, setEstimate] = useState<EstimateInfo | null>(null);
  const [pagesSpec, setPagesSpec] = useState("all");
  const [extractLyrics, setExtractLyrics] = useState(true);
  const [visualVerify, setVisualVerify] = useState(true);
  const [forceReconvert, setForceReconvert] = useState(false);
  const [publishPdfAllowed, setPublishPdfAllowed] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Estado del adaptador multi-formación
  const [arrangeMode, setArrangeMode] = useState<"creative" | "classic">("creative");
  const [presets, setPresets] = useState<ArrangePreset[]>([]);
  const [arrangePreset, setArrangePreset] = useState<string>("satb");
  const [arrangeStyle, setArrangeStyle] = useState<string>("classic");
  const [arrangeTranspose, setArrangeTranspose] = useState<number>(0);
  const [arrangeJobId, setArrangeJobId] = useState<string>(() => readLocalActiveId() ?? "");
  const [arrangeFile, setArrangeFile] = useState<File | null>(null);
  const [arranging, setArranging] = useState(false);
  const [arrangeError, setArrangeError] = useState<string | null>(null);
  const [arrangeResult, setArrangeResult] = useState<ArrangeResultInfo | null>(null);

  // Flujo voluntario "Aportar a OpenMusicRepository"
  const [contribOpen, setContribOpen] = useState(false);
  const [contribMode, setContribMode] = useState<"existing" | "new">(
    catalogWorkId ? "existing" : "new",
  );
  const [contribWorkId, setContribWorkId] = useState(catalogWorkId);
  const [contribTitle, setContribTitle] = useState(catalogTitle);
  const [contribComposer, setContribComposer] = useState("");
  const [contribResourceKind, setContribResourceKind] = useState("transcription");
  const [contribRights, setContribRights] = useState("");
  const [contribLicense, setContribLicense] = useState("PD");
  const [contribSource, setContribSource] = useState("");
  const [contribIncludePdf, setContribIncludePdf] = useState(false);
  const [contribEditedFile, setContribEditedFile] = useState<File | null>(null);
  const [contribBusy, setContribBusy] = useState(false);
  const [contribError, setContribError] = useState<string | null>(null);
  const [contribSuccessId, setContribSuccessId] = useState<number | null>(null);
  const [contribFilesCount, setContribFilesCount] = useState<number>(0);

  // Acciones del taller y reproductor coral
  const [deepStudyBusy, setDeepStudyBusy] = useState(false);
  const [savePrivateBusy, setSavePrivateBusy] = useState(false);
  const [jobActionNotice, setJobActionNotice] = useState<string | null>(null);
  const [audioParts, setAudioParts] = useState<Array<{ part_index: number; part_name: string; is_vocal: boolean; has_lyrics: boolean }> | null>(null);
  const [audioMode, setAudioMode] = useState<"tutti" | "focus" | "solo">("tutti");
  const [audioPartIdx, setAudioPartIdx] = useState<number>(1);
  const [audioUnrolled, setAudioUnrolled] = useState(false);
  const [audioSrc, setAudioSrc] = useState<string | null>(null);
  const [audioLoading, setAudioLoading] = useState(false);
  const [audioElapsed, setAudioElapsed] = useState(0);
  const [audioError, setAudioError] = useState<string | null>(null);
  const [audioAbort, setAudioAbort] = useState<AbortController | null>(null);
  const [videoBusy, setVideoBusy] = useState<null | "single" | "pack">(null);
  const [videoElapsed, setVideoElapsed] = useState(0);

  // Notas/comentarios por partitura (persistidos en localStorage)
  const [jobNotes, setJobNotes] = useState<Record<string, string>>(() => readLocalNotes());
  const setJobNote = useCallback((jobId: string, text: string) => {
    setJobNotes((prev) => {
      const next = { ...prev, [jobId]: text };
      writeLocalNotes(next);
      return next;
    });
  }, []);

  // Visor sincronizado de partitura SVG + cursor deslizante para Ensayo (audio)
  const [scoreSvg, setScoreSvg] = useState<ScoreSvgData | null>(null);
  const [scoreSvgLoading, setScoreSvgLoading] = useState(false);
  const [showSyncScore, setShowSyncScore] = useState(true);
  const [scoreLayout, setScoreLayout] = useState<"ribbon" | "pages">("ribbon");
  const [jumpMeasureInput, setJumpMeasureInput] = useState("");
  const [cursorStyle, setCursorStyle] = useState<{ left: number; top: number; height: number; visible: boolean }>({
    left: 0,
    top: 0,
    height: 0,
    visible: false,
  });
  const [currentMeasureNum, setCurrentMeasureNum] = useState<number | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const scoreWrapRef = useRef<HTMLDivElement | null>(null);

  // Revisión musical inteligente
  const [reviewData, setReviewData] = useState<ScoreReviewData | null>(null);
  const [confidenceMap, setConfidenceMap] = useState<ConfidenceMapData | null>(null);
  const [confidenceVoice, setConfidenceVoice] = useState<number | "all">("all");
  const [selectedCellKey, setSelectedCellKey] = useState<string | null>(null);
  const [clipAudioUrl, setClipAudioUrl] = useState<string | null>(null);
  const [clipLoading, setClipLoading] = useState(false);
  const [reviewLoading, setReviewLoading] = useState(false);
  const [reviewError, setReviewError] = useState<string | null>(null);
  const [reviewClassical, setReviewClassical] = useState(false);
  const [reviewFilter, setReviewFilter] = useState<"all" | "error" | "warning" | "suggestion">("all");

  // Persistir historial local SOLO para sesiones anónimas (nunca mezclar con cuentas autenticadas)
  useEffect(() => {
    if (!token) writeLocalJobs(jobs);
  }, [jobs, token]);

  useEffect(() => {
    if (!token) writeLocalActiveId(activeJob?.job_id ?? null);
    if (activeJob && activeJob.status === "ready") {
      setArrangeJobId(activeJob.job_id);
    }
  }, [activeJob, token]);

  const removeJobFromRecents = useCallback(
    (jobId: string) => {
      setJobs((prev) => {
        const next = prev.filter((j) => j.job_id !== jobId);
        writeLocalJobs(next);
        setActiveJob((cur) => (cur?.job_id === jobId ? (next[0] ?? null) : cur));
        return next;
      });
      setJobNotes((prev) => {
        if (!(jobId in prev)) return prev;
        const next = { ...prev };
        delete next[jobId];
        writeLocalNotes(next);
        return next;
      });
      if (token) {
        void fetch(`/api/v1/omr/jobs/${encodeURIComponent(jobId)}`, {
          method: "DELETE",
          headers: authHeaders(token),
        }).catch(() => {});
      }
    },
    [token],
  );

  const selectJobInStudio = useCallback(
    (job: OmrJob, targetTab: "files" | "review" | "arrange" | "audio" = "files") => {
      setActiveJob(job);
      setStudioTab(targetTab);
      setJobActionNotice(null);
      setContribOpen(false);
      setAudioParts(null);
      setAudioError(null);
      setScoreSvg(null);
      setReviewData(null);
      setReviewError(null);
      setCursorStyle((prev) => ({ ...prev, visible: false }));
      setCurrentMeasureNum(null);
      if (audioSrc && audioSrc.startsWith("blob:")) {
        URL.revokeObjectURL(audioSrc);
      }
      setAudioSrc(null);
      setArrangeFile(null);
      setArrangeJobId(job.job_id);
      setArrangeError(null);
      setArrangeResult(null);
    },
    [audioSrc],
  );

  const loadStatusAndJobs = useCallback(async () => {
    try {
      const [stRes, jobsRes, presetsRes] = await Promise.all([
        fetch("/api/v1/omr/status", { headers: authHeaders(token) }),
        token ? fetch("/api/v1/omr/jobs", { headers: authHeaders(token) }) : Promise.resolve(null),
        fetch("/api/v1/omr/arrange/presets"),
      ]);
      if (stRes.ok) {
        const stJson = await stRes.json();
        if (stJson?.data) setStatus(stJson.data as OmrStatus);
      }
      if (presetsRes.ok) {
        const pJson = await presetsRes.json();
        if (Array.isArray(pJson?.data?.presets)) {
          setPresets(pJson.data.presets as ArrangePreset[]);
        }
      }

      if (jobsRes && jobsRes.ok) {
        const jJson = await jobsRes.json();
        if (Array.isArray(jJson?.data?.items)) {
          const remoteList = jJson.data.items as OmrJob[];
          setJobs(remoteList);
          setActiveJob((prev) => {
            if (prev) {
              const found = remoteList.find((x) => x.job_id === prev.job_id);
              if (found) return found;
            }
            const savedId = readLocalActiveId();
            return remoteList.find((x) => x.job_id === savedId) ?? remoteList[0] ?? null;
          });
        }
      } else {
        // Usuario anónimo: mostrar únicamente su propio historial anónimo local accesible
        const cached = readLocalJobs();
        if (cached.length === 0) {
          setJobs([]);
          setActiveJob(null);
        } else {
          // Verificar acceso real en paralelo y descartar jobs de sesiones cerradas (403/404)
          const verified = await Promise.all(
            cached.map(async (item) => {
              try {
                const r = await fetch(`/api/v1/omr/jobs/${encodeURIComponent(item.job_id)}`);
                if (r.status === 403 || r.status === 404) return null;
                if (r.ok) {
                  const j = await r.json();
                  if (j?.data) return j.data as OmrJob;
                }
                return item;
              } catch {
                return item;
              }
            }),
          );
          const validJobs = verified.filter((x): x is OmrJob => x !== null);
          writeLocalJobs(validJobs);
          setJobs(validJobs);
          if (validJobs.length === 0) {
            writeLocalActiveId(null);
            setActiveJob(null);
          } else {
            const savedId = readLocalActiveId();
            const target = validJobs.find((j) => j.job_id === savedId) ?? validJobs[0] ?? null;
            setActiveJob(target);
            writeLocalActiveId(target ? target.job_id : null);
          }
        }
      }
    } catch {
      /* silencioso en carga inicial */
    }
  }, [token]);

  useEffect(() => {
    if (authStatus === "refreshing") return;
    void loadStatusAndJobs();
  }, [authStatus, loadStatusAndJobs]);

  // Cargar revisión musical al abrir la pestaña "✓ Revisar partitura"
  useEffect(() => {
    if (studioTab !== "review" || !activeJob || activeJob.status !== "ready") return;
    let cancelled = false;
    setReviewLoading(true);
    setReviewError(null);
    const vtQs = activeJob.view_token ? `&vt=${encodeURIComponent(activeJob.view_token)}` : "";
    (async () => {
      try {
        const [res, cmapRes] = await Promise.all([
          fetch(
            `/api/v1/omr/jobs/${encodeURIComponent(activeJob.job_id)}/review?classical_counterpoint=${reviewClassical ? "true" : "false"}${vtQs}`,
            { headers: authHeaders(token) },
          ),
          fetch(
            `/api/v1/omr/jobs/${encodeURIComponent(activeJob.job_id)}/confidence-map?classical_counterpoint=${reviewClassical ? "true" : "false"}${vtQs}`,
            { headers: authHeaders(token) },
          ).catch(() => null),
        ]);
        const json = await res.json().catch(() => null);
        const cmapJson = cmapRes && cmapRes.ok ? await cmapRes.json().catch(() => null) : null;
        if (!cancelled) {
          if (res.ok && json?.data) {
            setReviewData(json.data as ScoreReviewData);
          } else {
            setReviewError(json?.error?.message ?? `No se pudo revisar la partitura (HTTP ${res.status}).`);
          }
          if (cmapJson?.data?.measures) {
            const cm = cmapJson.data as ConfidenceMapData;
            setConfidenceMap(cm);
            const firstSusp = cm.measures.find((m) => m.level === "red") ?? cm.measures.find((m) => m.level === "yellow");
            setSelectedCellKey(firstSusp ? `${firstSusp.part_index}:${firstSusp.measure}` : null);
          } else {
            setConfidenceMap(null);
          }
        }
      } catch {
        if (!cancelled) setReviewError("Error de conexión al ejecutar la revisión musical.");
      } finally {
        if (!cancelled) setReviewLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [studioTab, activeJob, reviewClassical, token]);

  // Cargar partes de audio y partitura SVG sincronizada al entrar en "Ensayo (audio)"
  useEffect(() => {
    if (studioTab !== "audio" || !activeJob || activeJob.status !== "ready") return;
    let cancelled = false;
    const vtQs = activeJob.view_token ? `&vt=${encodeURIComponent(activeJob.view_token)}` : "";
    if (audioParts === null) {
      (async () => {
        try {
          const res = await fetch(
            `/api/v1/omr/jobs/${encodeURIComponent(activeJob.job_id)}/audio/parts?_=1${vtQs}`,
            { headers: authHeaders(token) },
          );
          const json = await res.json().catch(() => null);
          if (!cancelled && res.ok && json?.data?.parts) {
            setAudioParts(json.data.parts);
          }
        } catch {
          /* ignore */
        }
      })();
    }
    if (showSyncScore) {
      setScoreSvgLoading(true);
      (async () => {
        try {
          const res = await fetch(
            `/api/v1/omr/jobs/${encodeURIComponent(activeJob.job_id)}/score-svg?unrolled=${audioUnrolled ? "true" : "false"}&layout=${scoreLayout}${vtQs}`,
            { headers: authHeaders(token) },
          );
          const json = await res.json().catch(() => null);
          if (!cancelled && res.ok && json?.data?.pages) {
            setScoreSvg(json.data as ScoreSvgData);
          }
        } catch {
          /* ignore */
        } finally {
          if (!cancelled) setScoreSvgLoading(false);
        }
      })();
    }
    return () => {
      cancelled = true;
    };
  }, [studioTab, activeJob, audioParts, audioUnrolled, showSyncScore, scoreLayout, token]);

  // Cursor deslizante sincronizado a 60fps con el elemento <audio>
  useEffect(() => {
    if (!audioSrc || !scoreSvg || !showSyncScore) return;
    let rafId = 0;
    let lastScrolledTop = -1;
    const isRibbon = (scoreSvg.layout ?? scoreLayout) === "ribbon";

    const getMeasureContentSpan = (gEl: SVGGElement) => {
      const gRect = gEl.getBoundingClientRect();
      // En el primer compás (o tras cambio de armadura/clave), evitar el ancho de clave+armadura
      const musicalEls = gEl.querySelectorAll(".note, .rest, .mRest");
      if (musicalEls.length > 0) {
        let minL = Infinity;
        let maxR = -Infinity;
        musicalEls.forEach((node) => {
          const r = node.getBoundingClientRect();
          if (r.width > 0) {
            if (r.left < minL) minL = r.left;
            if (r.right > maxR) maxR = r.right;
          }
        });
        if (Number.isFinite(minL) && Number.isFinite(maxR) && maxR > minL) {
          const spanL = Math.max(gRect.left, minL - 6);
          const spanR = Math.max(maxR + 4, gRect.right - 2);
          return { left: spanL, width: Math.max(8, spanR - spanL), top: gRect.top, height: gRect.height };
        }
      }
      return { left: gRect.left, width: Math.max(8, gRect.width), top: gRect.top, height: gRect.height };
    };

    const updateCursor = () => {
      const audioEl = audioRef.current;
      const wrapEl = scoreWrapRef.current;
      if (audioEl && wrapEl && scoreSvg.measures.length > 0) {
        const t = audioEl.currentTime;
        const ms = scoreSvg.measures;
        let idx = ms.findIndex((m) => t >= m.start_s && t < m.end_s);
        if (idx < 0 && t >= (ms[ms.length - 1]?.end_s ?? 0)) idx = ms.length - 1;
        if (idx >= 0) {
          const m = ms[idx];
          if (m) {
            const gMeasures = wrapEl.querySelectorAll("g.measure");
            const gEl = gMeasures[idx] as SVGGElement | undefined;
            if (gEl) {
              const wrapRect = wrapEl.getBoundingClientRect();
              const span = getMeasureContentSpan(gEl);
              const dur = Math.max(0.05, m.end_s - m.start_s);
              const frac = Math.min(1, Math.max(0, (t - m.start_s) / dur));
              const contentX = span.left - wrapRect.left + wrapEl.scrollLeft + span.width * frac;
              const top = span.top - wrapRect.top + wrapEl.scrollTop;
              const height = Math.max(24, span.height);
              setCurrentMeasureNum(m.number);

              if (isRibbon) {
                // Desplazamiento continuo de derecha a izquierda manteniendo el cursor fijo al 25 %
                const anchorX = wrapEl.clientWidth * 0.25;
                wrapEl.scrollLeft = Math.max(0, contentX - anchorX);
                setCursorStyle({ left: anchorX, top, height, visible: true });
              } else {
                setCursorStyle({ left: contentX, top, height, visible: true });
                // Auto-scroll suave cuando el cursor cambia de sistema
                if (Math.abs(top - lastScrolledTop) > height * 0.6) {
                  lastScrolledTop = top;
                  const targetScroll = Math.max(0, top - 60);
                  if (
                    top < wrapEl.scrollTop + 20 ||
                    top + height > wrapEl.scrollTop + wrapEl.clientHeight - 20
                  ) {
                    wrapEl.scrollTo({ top: targetScroll, behavior: "smooth" });
                  }
                }
              }
            }
          }
        }
      }
      if (audioRef.current && !audioRef.current.paused) {
        rafId = window.requestAnimationFrame(updateCursor);
      }
    };

    const el = audioRef.current;
    const onPlay = () => {
      rafId = window.requestAnimationFrame(updateCursor);
    };
    const onSeekOrPause = () => {
      updateCursor();
    };
    if (el) {
      el.addEventListener("play", onPlay);
      el.addEventListener("timeupdate", onSeekOrPause);
      el.addEventListener("seeked", onSeekOrPause);
      if (!el.paused) onPlay();
    }
    return () => {
      window.cancelAnimationFrame(rafId);
      if (el) {
        el.removeEventListener("play", onPlay);
        el.removeEventListener("timeupdate", onSeekOrPause);
        el.removeEventListener("seeked", onSeekOrPause);
      }
    };
  }, [audioSrc, scoreSvg, showSyncScore]);

  const handleScoreClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!scoreSvg || !audioRef.current || !scoreWrapRef.current) return;
    const target = (e.target as Element | null)?.closest("g.measure");
    if (!target) return;
    const allMeasures = Array.from(scoreWrapRef.current.querySelectorAll("g.measure"));
    const idx = allMeasures.indexOf(target);
    const m = idx >= 0 ? scoreSvg.measures[idx] : undefined;
    if (m) {
      audioRef.current.currentTime = m.start_s;
      setCurrentMeasureNum(m.number);
    }
  };

  // Polling de progreso mientras haya un job activo en curso
  useEffect(() => {
    if (!activeJob || (activeJob.status !== "queued" && activeJob.status !== "running")) return;
    const timer = setInterval(async () => {
      try {
        const res = await fetch(`/api/v1/omr/jobs/${encodeURIComponent(activeJob.job_id)}`, {
          headers: authHeaders(token),
        });
        if (!res.ok) return;
        const json = await res.json();
        if (json?.data) {
          const updated = json.data as OmrJob;
          setActiveJob(updated);
          setJobs((prev) => [updated, ...prev.filter((j) => j.job_id !== updated.job_id)]);
          if (updated.status === "ready" || updated.status === "failed" || updated.status === "cancelled") {
            void loadStatusAndJobs();
          }
        }
      } catch {
        /* reintentará */
      }
    }, 3500);
    return () => clearInterval(timer);
  }, [activeJob, token, loadStatusAndJobs]);

  const onFileSelected = async (selected: File | null) => {
    setFile(selected);
    setEstimate(null);
    setError(null);
    if (!selected) return;

    if (isMusicXmlFilename(selected.name)) {
      setSourceMode("musicxml");
      return;
    }

    setSourceMode("pdf");
    const fd = new FormData();
    fd.append("file", selected);
    try {
      const res = await fetch("/api/v1/omr/estimate", { method: "POST", body: fd });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        if (res.status === 413) {
          setError("El PDF supera el tamaño máximo permitido por el servidor (máx. 40 MB).");
        } else {
          setError(json?.error?.message ?? `No se pudo leer el PDF (HTTP ${res.status}).`);
        }
        return;
      }
      const est = json?.data as EstimateInfo;
      if (est) {
        setEstimate(est);
        setPagesSpec("all");
      }
    } catch {
      setError("No se pudo conectar con el servidor para analizar el PDF.");
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setJobActionNotice(null);

    if (sourceMode === "musicxml" || (file && isMusicXmlFilename(file.name))) {
      if (!file) {
        setError("Selecciona un fichero .musicxml, .xml o .mxl desde tu equipo.");
        return;
      }
      setSubmitting(true);
      try {
        const fd = new FormData();
        fd.append("file", file);
        const res = await fetch("/api/v1/omr/jobs/import-musicxml", {
          method: "POST",
          headers: authHeaders(token),
          body: fd,
        });
        const json = await res.json().catch(() => null);
        if (!res.ok) {
          setError(json?.error?.message ?? `Error ${res.status} al cargar el MusicXML.`);
          return;
        }
        const created = json.data.job as OmrJob;
        setJobs((prev) => [created, ...prev.filter((j) => j.job_id !== created.job_id)]);
        setFile(null);
        selectJobInStudio(created, "files");
        setJobActionNotice(
          `Partitura "${created.filename}" cargada en el taller. Puedes editarla, adaptarla o escuchar pistas de ensayo.`,
        );
      } catch {
        setError("Error de conexión al cargar el MusicXML.");
      } finally {
        setSubmitting(false);
      }
      return;
    }

    if (!file && !catalogPdfUrl) {
      setError("Selecciona un fichero PDF o MusicXML desde tu equipo.");
      return;
    }
    setSubmitting(true);
    try {
      const fd = new FormData();
      if (file) {
        fd.append("file", file);
      } else {
        fd.append("source_url", catalogPdfUrl);
      }
      if (pagesSpec.trim() && pagesSpec.trim().toLowerCase() !== "all") {
        fd.append("pages", pagesSpec.trim());
      }
      fd.append("extract_lyrics", String(extractLyrics));
      fd.append("visual_verify", String(visualVerify));
      fd.append("force_reconvert", String(forceReconvert));
      fd.append("publish_pdf_allowed", String(publishPdfAllowed));
      if (catalogWorkId) fd.append("work_id", catalogWorkId);

      const res = await fetch("/api/v1/omr/jobs", {
        method: "POST",
        headers: authHeaders(token),
        body: fd,
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        if (res.status === 413) {
          setError("El PDF supera el tamaño máximo permitido (máx. 40 MB).");
        } else {
          setError(json?.error?.message ?? `Error ${res.status} al crear la conversión.`);
        }
        return;
      }
      const created = json.data.job as OmrJob;
      setJobs((prev) => [created, ...prev.filter((j) => j.job_id !== created.job_id)]);
      selectJobInStudio(created, "files");
      if (json.data.quota && status) {
        setStatus({ ...status, quota: json.data.quota as QuotaInfo });
      }
    } catch {
      setError("Error de conexión con el servidor.");
    } finally {
      setSubmitting(false);
    }
  };

  const openProtectedBlob = async (url: string, contentType: string, downloadName?: string) => {
    setError(null);
    try {
      const res = await fetch(url, { headers: authHeaders(token) });
      if (!res.ok) {
        const j = await res.json().catch(() => null);
        setError(j?.error?.message ?? `Error ${res.status} al descargar el recurso.`);
        return;
      }
      const blob = new Blob([await res.arrayBuffer()], { type: contentType });
      const blobUrl = URL.createObjectURL(blob);
      if (downloadName) {
        const a = document.createElement("a");
        a.href = blobUrl;
        a.download = downloadName;
        a.click();
      } else {
        window.open(blobUrl, "_blank", "noopener,noreferrer");
      }
    } catch {
      setError("No se pudo abrir el recurso.");
    }
  };

  const downloadDirectOrBlob = (url: string, contentType: string, downloadName: string, viewToken?: string) => {
    if (viewToken) {
      const sep = url.includes("?") ? "&" : "?";
      const a = document.createElement("a");
      a.href = `${url}${sep}vt=${encodeURIComponent(viewToken)}`;
      a.download = downloadName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      return;
    }
    void openProtectedBlob(url, contentType, downloadName);
  };

  const openInMuseEncore = (
    jobId: string,
    filename?: string,
    viewToken?: string,
    unrolled = false,
  ) => {
    const stem =
      stripScoreExt(filename || "partitura")
        .replace(/[^a-zA-Z0-9._-]+/g, "_")
        .replace(/^_+|_+$/g, "") || "partitura";
    const qs = viewToken ? `?vt=${encodeURIComponent(viewToken)}` : "";
    const pathSegment = unrolled
      ? `/api/v1/omr/jobs/${encodeURIComponent(jobId)}/unrolled/${encodeURIComponent(stem)}_entera.musicxml${qs}`
      : `/api/v1/omr/jobs/${encodeURIComponent(jobId)}/file/${encodeURIComponent(stem)}.musicxml${qs}`;
    const source = new URL(pathSegment, window.location.origin).toString();
    const viewerBase =
      import.meta.env.VITE_MUSEENCORE_VIEWER_URL || `${window.location.origin}/muse/`;
    window.open(`${viewerBase}?url=${encodeURIComponent(source)}`, "_blank", "noopener");
  };

  const handleArrange = async (e: React.FormEvent) => {
    e.preventDefault();
    setArrangeError(null);
    setArrangeResult(null);
    const targetJobId = arrangeFile ? "" : arrangeJobId || activeJob?.job_id || "";
    if (!arrangeFile && !targetJobId) {
      setArrangeError("Carga una partitura en el taller o selecciona un archivo .musicxml/.mxl.");
      return;
    }
    setArranging(true);
    try {
      const fd = new FormData();
      fd.append("preset", arrangePreset);
      fd.append("transpose_semitones", String(arrangeTranspose));
      fd.append("style", arrangeStyle);
      if (arrangeFile) {
        fd.append("file", arrangeFile);
      } else {
        fd.append("job_id", targetJobId);
      }
      const res = await fetch("/api/v1/omr/arrange", {
        method: "POST",
        headers: authHeaders(token),
        body: fd,
      });
      if (!res.ok) {
        const j = await res.json().catch(() => null);
        setArrangeError(j?.error?.message ?? `Error ${res.status} al adaptar la partitura.`);
        return;
      }
      const baseName = arrangeFile
        ? stripScoreExt(arrangeFile.name)
        : stripScoreExt(jobs.find((j) => j.job_id === targetJobId)?.filename ?? activeJob?.filename ?? "partitura");
      const transSuffix =
        arrangeTranspose !== 0 ? `_${arrangeTranspose > 0 ? `+${arrangeTranspose}` : arrangeTranspose}st` : "";
      const styleMeta = CHORAL_STYLE_OPTIONS.find((s) => s.id === arrangeStyle);
      const isChoral = ["satb", "satb_accomp", "ssa", "ttbb"].includes(arrangePreset);
      const styleNote = isChoral && styleMeta ? ` · ${styleMeta.label}` : "";
      const outName = `${baseName}_${arrangePreset}${isChoral && arrangeStyle !== "classic" ? `_${arrangeStyle}` : ""}${transSuffix}.musicxml`;
      const blob = new Blob([await res.arrayBuffer()], { type: "application/vnd.recordare.musicxml+xml" });
      const blobUrl = URL.createObjectURL(blob);

      const selectedPreset = presets.find((p) => p.id === arrangePreset);
      const presetLabel = selectedPreset?.label ?? arrangePreset;

      // Añadir la adaptación a «Partituras recientes» (sin forzar descarga automática)
      let adaptedJob: OmrJob | undefined;
      const importFd = new FormData();
      importFd.append("file", new File([blob], outName, { type: "application/xml" }));
      const impRes = await fetch("/api/v1/omr/jobs/import-musicxml", {
        method: "POST",
        headers: authHeaders(token),
        body: importFd,
      });
      const impJson = await impRes.json().catch(() => null);
      if (impRes.ok && impJson?.data?.job) {
        adaptedJob = impJson.data.job as OmrJob;
        setJobs((prev) => [adaptedJob!, ...prev.filter((j) => j.job_id !== adaptedJob!.job_id)]);
        setJobNote(
          adaptedJob.job_id,
          `Borrador: ${presetLabel}${styleNote}${arrangeTranspose !== 0 ? ` (${arrangeTranspose > 0 ? `+${arrangeTranspose}` : arrangeTranspose} st)` : ""}`,
        );
      } else {
        setArrangeError(
          impJson?.error?.message ??
            `La adaptación se generó, pero no se pudo añadir a recientes (HTTP ${impRes.status}). Puedes descargarla abajo.`,
        );
      }

      setArrangeResult({
        filename: outName,
        presetLabel,
        mode: res.headers.get("X-Arrange-Mode") ?? "extracted",
        key: res.headers.get("X-Arrange-Key") ?? "—",
        parts: res.headers.get("X-Arrange-Parts") ?? "—",
        measures: res.headers.get("X-Arrange-Measures") ?? "—",
        blobUrl,
        adaptedJob,
      });
    } catch {
      setArrangeError("Error de conexión al adaptar la partitura.");
    } finally {
      setArranging(false);
    }
  };

  const buildAudioUrl = (job: OmrJob, download = false) => {
    const p = new URLSearchParams();
    p.set("mode", audioMode);
    if (audioMode !== "tutti") p.set("part_index", String(audioPartIdx));
    p.set("unrolled", audioUnrolled ? "true" : "false");
    p.set("format", "mp3");
    if (download) p.set("download", "1");
    if (job.view_token) p.set("vt", job.view_token);
    return `/api/v1/omr/jobs/${encodeURIComponent(job.job_id)}/audio?${p.toString()}`;
  };

  const handlePlayAudio = async (job: OmrJob) => {
    if (audioAbort) audioAbort.abort();
    const ctrl = new AbortController();
    setAudioAbort(ctrl);
    setAudioError(null);
    setAudioLoading(true);
    setAudioElapsed(0);
    const t0 = Date.now();
    const timer = window.setInterval(() => {
      setAudioElapsed(Math.floor((Date.now() - t0) / 1000));
    }, 1000);
    try {
      const url = `${buildAudioUrl(job, false)}&_t=${Date.now()}`;
      const res = await fetch(url, { headers: authHeaders(token), signal: ctrl.signal });
      if (!res.ok) {
        const errJson = await res.json().catch(() => null);
        setAudioError(errJson?.error?.message ?? `Error ${res.status} generando el audio.`);
        return;
      }
      const blob = await res.blob();
      if (audioSrc && audioSrc.startsWith("blob:")) {
        URL.revokeObjectURL(audioSrc);
      }
      setAudioSrc(URL.createObjectURL(blob));
    } catch (e: unknown) {
      if (!(e instanceof DOMException && e.name === "AbortError")) {
        setAudioError("No se pudo conectar o se superó el tiempo de espera al generar el audio.");
      }
    } finally {
      window.clearInterval(timer);
      setAudioLoading(false);
      setAudioAbort(null);
    }
  };

  const handleDownloadVideo = async (job: OmrJob, kind: "single" | "pack") => {
    setAudioError(null);
    setVideoBusy(kind);
    setVideoElapsed(0);
    const t0 = Date.now();
    const timer = window.setInterval(() => {
      setVideoElapsed(Math.floor((Date.now() - t0) / 1000));
    }, 1000);
    try {
      const p = new URLSearchParams();
      p.set("unrolled", audioUnrolled ? "true" : "false");
      if (job.view_token) p.set("vt", job.view_token);
      let url = "";
      let outName = "";
      const publicAuthor = (user?.nickname || user?.name || "").trim();
      if (publicAuthor) p.set("author_name", publicAuthor);
      if (kind === "single") {
        p.set("mode", audioMode);
        if (audioMode !== "tutti") p.set("part_index", String(audioPartIdx));
        url = `/api/v1/omr/jobs/${encodeURIComponent(job.job_id)}/video?${p.toString()}`;
        const partTag = audioMode === "tutti" ? "tutti" : `${audioMode}_v${audioPartIdx}`;
        outName = `${stripScoreExt(job.filename)}_${partTag}.mp4`;
      } else {
        p.set("include_tutti", "true");
        url = `/api/v1/omr/jobs/${encodeURIComponent(job.job_id)}/videos-pack?${p.toString()}`;
        outName = `${stripScoreExt(job.filename)}_videos_voces.zip`;
      }
      const res = await fetch(url, { headers: authHeaders(token) });
      if (!res.ok) {
        const errJson = await res.json().catch(() => null);
        setAudioError(errJson?.error?.message ?? `Error ${res.status} al generar el vídeo.`);
        return;
      }
      const blob = await res.blob();
      const blobUrl = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = blobUrl;
      a.download = outName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(blobUrl), 15000);
    } catch {
      setAudioError("No se pudo conectar o se superó el tiempo de espera al generar el vídeo.");
    } finally {
      window.clearInterval(timer);
      setVideoBusy(null);
    }
  };

  const handleLaunchDeepStudy = async (jobId: string) => {
    setError(null);
    setJobActionNotice(null);
    setDeepStudyBusy(true);
    try {
      const res = await fetch(`/api/v1/omr/jobs/${encodeURIComponent(jobId)}/deep-study`, {
        method: "POST",
        headers: authHeaders(token),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        setError(json?.error?.message ?? `Error ${res.status} al iniciar el estudio profundo.`);
        return;
      }
      const updated = json.data as OmrJob;
      setActiveJob(updated);
      setJobs((prev) => prev.map((j) => (j.job_id === jobId ? updated : j)));
      setJobActionNotice("Estudio profundo en curso sobre los pentagramas con incidencias…");
    } catch {
      setError("No se pudo conectar para iniciar el estudio profundo.");
    } finally {
      setDeepStudyBusy(false);
    }
  };

  const handleSavePrivate = async (jobId: string) => {
    setError(null);
    setJobActionNotice(null);
    setSavePrivateBusy(true);
    try {
      const res = await fetch(`/api/v1/omr/jobs/${encodeURIComponent(jobId)}/save-private`, {
        method: "POST",
        headers: authHeaders(token),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        setError(json?.error?.message ?? `Error ${res.status} al guardar en tu área privada.`);
        return;
      }
      const updated = json.data as OmrJob;
      setActiveJob(updated);
      setJobs((prev) => prev.map((j) => (j.job_id === jobId ? updated : j)));
      setJobActionNotice("Trabajo guardado en tu área privada (no se ha compartido con OSAP).");
    } catch {
      setError("No se pudo guardar el trabajo en tu área privada.");
    } finally {
      setSavePrivateBusy(false);
    }
  };

  const openContributePanel = (job: OmrJob) => {
    setContribOpen((prev) => !prev);
    setContribError(null);
    setContribSuccessId(null);
    if (job.work_id) {
      setContribMode("existing");
      setContribWorkId(job.work_id);
    } else if (!contribTitle) {
      setContribTitle(stripScoreExt(job.filename).replace(/[_-]+/g, " ").trim());
    }
  };

  const handleSubmitContribution = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeJob || !user) return;
    setContribError(null);
    setContribSuccessId(null);
    if (!contribRights) {
      setContribError("Debes seleccionar expresamente la declaración de derechos y procedencia.");
      return;
    }
    if (contribMode === "existing" && !contribWorkId.trim()) {
      setContribError("Indica el ID de la obra existente o cambia a «Obra nueva».");
      return;
    }
    if (contribMode === "new" && !contribTitle.trim()) {
      setContribError("Indica el título de la obra nueva.");
      return;
    }
    setContribBusy(true);
    try {
      const fd = new FormData();
      fd.append("rights_declaration", contribRights);
      fd.append("resource_kind", contribResourceKind);
      if (contribMode === "existing") {
        fd.append("target_work_id", contribWorkId.trim());
      } else {
        fd.append("title", contribTitle.trim());
      }
      if (contribComposer.trim()) fd.append("composer_name", contribComposer.trim());
      if (contribLicense.trim()) fd.append("license", contribLicense.trim());
      if (contribSource.trim()) fd.append("declared_source", contribSource.trim());
      fd.append("include_pdf", contribIncludePdf ? "true" : "false");
      fd.append("pdf_rights_confirmed", contribIncludePdf ? "true" : "false");
      if (contribEditedFile) {
        fd.append("edited_musicxml", contribEditedFile);
      }
      const res = await fetch(
        `/api/v1/omr/jobs/${encodeURIComponent(activeJob.job_id)}/contribute`,
        { method: "POST", headers: authHeaders(token), body: fd },
      );
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.success) {
        setContribError(json?.error?.message ?? "No se pudo crear la aportación.");
      } else {
        setContribSuccessId(Number(json.data?.id ?? 0) || null);
        setContribFilesCount(Array.isArray(json.data?.artifacts) ? json.data.artifacts.length : 0);
        setContribEditedFile(null);
      }
    } catch {
      setContribError("Error de conexión al enviar la aportación.");
    } finally {
      setContribBusy(false);
    }
  };

  const handleCancelJob = async (jobId: string) => {
    setCancelling(true);
    setError(null);
    try {
      const res = await fetch(`/api/v1/omr/jobs/${encodeURIComponent(jobId)}/cancel`, {
        method: "POST",
        headers: authHeaders(token),
      });
      const json = await res.json().catch(() => null);
      if (res.ok && json?.data) {
        const updated = json.data as OmrJob;
        setActiveJob(updated);
        setJobs((prev) => [updated, ...prev.filter((j) => j.job_id !== updated.job_id)]);
        void loadStatusAndJobs();
      } else {
        setError(json?.error?.message ?? "No se pudo cancelar la conversión.");
      }
    } catch {
      setError("Error de conexión al cancelar la conversión.");
    } finally {
      setCancelling(false);
    }
  };

  const quota = status?.quota;
  const isConverting = Boolean(
    activeJob && (activeJob.status === "queued" || activeJob.status === "running"),
  );
  const currentPreset = presets.find((p) => p.id === arrangePreset) ?? null;

  const activeParts = activeJob?.summary?.parts_count ?? activeJob?.summary?.parts;
  const activeMeasures = activeJob?.summary?.measures_per_part ?? activeJob?.summary?.measures;
  const activeRhythm = activeJob?.summary?.rhythm_accuracy_pct ?? activeJob?.summary?.rhythm_ok_pct;
  const activeLyrics = activeJob?.summary?.lyrics_attached ?? activeJob?.summary?.lyrics_count;
  const isDirectXmlImport =
    activeJob?.source_kind === "musicxml_import" || activeJob?.summary?.source_kind === "musicxml_import";

  return (
    <div className="space-y-4">
      {/* A. Cabecera compacta + estado */}
      <PageHero
        eyebrow={st("hero.eyebrow")}
        title={st("hero.title")}
        subtitle={st("hero.subtitle")}
      >
        <div className="mt-2.5 flex flex-wrap items-center gap-2 text-xs">
          <a
            href="/manual-omr.html"
            target="_blank"
            rel="noopener noreferrer"
            className="rounded-lg border border-osap-accent px-2.5 py-1 font-semibold text-osap-accent hover:bg-osap-accent-soft"
          >
            {st("hero.manual")}
          </a>
          {status ? (
            <span
              className={`rounded-full px-2.5 py-1 font-medium ${
                status.service_online
                  ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-200"
                  : "bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-200"
              }`}
            >
              {status.service_online
                ? st("status.online", { pending: status.queue_pending })
                : typeof window !== "undefined" &&
                    ["localhost", "127.0.0.1", "osap-app"].includes(window.location.hostname)
                  ? st("status.localStandby")
                  : st("status.maintenance")}
            </span>
          ) : null}
          {quota ? (
            <span className="rounded-full border border-osap-border bg-osap-surface px-2.5 py-1 text-osap-ink">
              {quota.is_admin
                ? st("quota.admin")
                : quota.promo_free_until
                  ? st("quota.promo", {
                      date: quota.promo_free_until.split("-").reverse().join("/"),
                      used: quota.used_today,
                      limit: quota.daily_limit,
                    })
                  : !user
                    ? st("quota.visitor", { used: quota.used_today, limit: quota.daily_limit })
                    : st("quota.user", {
                        used: quota.used_today,
                        limit: quota.daily_limit,
                        bonus: quota.bonus_credits,
                      })}
            </span>
          ) : null}
        </div>
      </PageHero>

      {/* Invitación a directores / grupos para trabajar en Chorus (o indicador si ya viene de Chorus) */}
      {chorusNameParam ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-teal-300 bg-teal-50/70 px-4 py-2 text-xs text-teal-950">
          <span className="font-semibold">
            🎼 {st("chorus.connectedBadge", { name: chorusNameParam })}
          </span>
          <a
            href={`${getChorusBaseUrl()}/#dashboard-repertorio`}
            target="_blank"
            rel="noopener noreferrer"
            className="font-semibold text-teal-800 underline hover:text-teal-950"
          >
            {st("chorus.openChorus")}
          </a>
        </div>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-teal-200 bg-teal-50/50 px-4 py-2.5 text-xs">
          <div className="min-w-0 flex-1">
            <span className="font-semibold text-teal-950">🎼 {st("chorus.bannerTitle")}</span>{" "}
            <span className="text-teal-900/90">{st("chorus.bannerBody")}</span>
          </div>
          <a
            href={getChorusBaseUrl()}
            target="_blank"
            rel="noopener noreferrer"
            className="shrink-0 rounded-lg bg-teal-800 px-3 py-1.5 font-semibold text-white hover:bg-teal-900"
          >
            {st("chorus.bannerCta")}
          </a>
        </div>
      )}

      {/* Selector de punto de partida */}
      <div className="inline-flex rounded-xl border border-osap-border bg-osap-surface p-1 text-xs font-semibold shadow-sm">
        <button
          type="button"
          onClick={() => {
            setSourceMode("pdf");
            setError(null);
          }}
          className={`rounded-lg px-3.5 py-1.5 transition ${
            sourceMode === "pdf"
              ? "bg-osap-accent text-white shadow-sm"
              : "text-osap-muted hover:text-osap-ink"
          }`}
        >
          {st("mode.pdf")}
        </button>
        <button
          type="button"
          onClick={() => {
            setSourceMode("musicxml");
            setError(null);
            if (activeJob?.status === "ready") setStudioTab("arrange");
          }}
          className={`rounded-lg px-3.5 py-1.5 transition ${
            sourceMode === "musicxml"
              ? "bg-osap-accent text-white shadow-sm"
              : "text-osap-muted hover:text-osap-ink"
          }`}
        >
          {st("mode.musicxml")}
        </button>
      </div>

      {/* B. Espacio de trabajo unificado en 2 columnas */}
      <div className="grid items-start gap-5 lg:grid-cols-12">
        {/* Columna izquierda (~35%): Origen y carga */}
        <form
          onSubmit={(e) => void handleSubmit(e)}
          className="space-y-3.5 rounded-xl border border-osap-border bg-osap-surface p-4 shadow-sm lg:col-span-4"
        >
          <div>
            <h2 className="font-display text-sm font-semibold text-osap-ink">
              {sourceMode === "pdf" ? st("upload.titlePdf") : st("upload.titleXml")}
            </h2>
            <p className="mt-0.5 text-xs text-osap-muted">
              {sourceMode === "pdf" ? st("upload.hintPdf") : st("upload.hintXml")}
            </p>
          </div>

          {catalogPdfUrl && !file && sourceMode === "pdf" ? (
            <div className="rounded-lg border border-osap-accent/40 bg-osap-accent-soft/40 p-2.5 text-xs">
              <p className="font-medium text-osap-ink">
                {st("upload.catalogPdf")} <strong>{catalogTitle || catalogPdfUrl}</strong>
              </p>
            </div>
          ) : null}

          {/* Zona de arrastre única */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragOver(true);
            }}
            onDragLeave={() => setDragOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragOver(false);
              const dropped = e.dataTransfer.files?.[0] ?? null;
              if (dropped) void onFileSelected(dropped);
            }}
            className={`rounded-xl border-2 border-dashed p-4 text-center transition ${
              dragOver
                ? "border-osap-accent bg-osap-accent-soft/40"
                : "border-osap-border bg-osap-bg/60 hover:border-osap-accent/60"
            }`}
          >
            <input
              id="omr-unified-file"
              type="file"
              accept=".pdf,.jpg,.jpeg,.png,.webp,.tif,.tiff,.musicxml,.xml,.mxl,application/pdf,image/jpeg,image/png,image/webp,image/tiff,application/vnd.recordare.musicxml+xml"
              onChange={(e) => void onFileSelected(e.target.files?.[0] ?? null)}
              className="sr-only"
            />
            <label
              htmlFor="omr-unified-file"
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-osap-accent bg-osap-surface px-3 py-1.5 text-xs font-semibold text-osap-accent hover:bg-osap-accent-soft"
            >
              {file ? st("upload.changeFile") : st("upload.chooseFile")}
            </label>
            {file ? (
              <div className="mt-2.5 space-y-1 text-xs">
                <p className="truncate font-semibold text-osap-ink" title={file.name}>
                  {file.name}
                </p>
                <p className="text-osap-muted">
                  {formatFileSize(file.size)} ·{" "}
                  <button
                    type="button"
                    onClick={() => {
                      setFile(null);
                      setEstimate(null);
                      setError(null);
                    }}
                    className="underline hover:text-osap-ink"
                  >
                    {st("upload.remove")}
                  </button>
                </p>
              </div>
            ) : (
              <p className="mt-2 text-[11px] text-osap-muted">
                {st("upload.accepts")}
              </p>
            )}
          </div>

          {estimate && sourceMode === "pdf" ? (
            <div
              className={`rounded-lg border p-2.5 text-xs ${
                estimate.warn_long
                  ? "border-amber-300 bg-amber-50 text-amber-900"
                  : "border-osap-border bg-osap-bg text-osap-ink"
              }`}
            >
              <p className="font-medium">
                {st("upload.estimate", {
                  pages: estimate.pages,
                  min: estimate.estimated_minutes_min,
                  max: estimate.estimated_minutes_max,
                })}
              </p>
              {estimate.warn_long ? (
                <p className="mt-1 text-[11px]">
                  {st("upload.warnLong")}
                </p>
              ) : null}
            </div>
          ) : null}

          {/* Opciones OMR visibles por defecto para poder acotar páginas fácilmente */}
          {sourceMode === "pdf" ? (
            <details open className="rounded-lg border border-osap-border bg-osap-bg/50 px-3 py-2 text-xs">
              <summary className="cursor-pointer font-semibold text-osap-ink">
                {st("upload.advanced")}
              </summary>
              <div className="mt-2.5 space-y-2.5 border-t border-osap-border/60 pt-2.5">
                <div>
                  <label className="block text-[11px] font-medium text-osap-muted" htmlFor="omr-pages">
                    {st("upload.pagesLabel")}
                  </label>
                  <input
                    id="omr-pages"
                    type="text"
                    value={pagesSpec}
                    onChange={(e) => setPagesSpec(e.target.value)}
                    placeholder="all, 1-4, 3-fin, 3-"
                    title="all, 1-3, 3-fin, 3-end, 3-"
                    className="mt-1 w-full rounded-lg border border-osap-border bg-osap-surface px-2.5 py-1 text-xs text-osap-ink"
                  />
                </div>
                <label className="flex items-center gap-2 text-osap-ink">
                  <input
                    type="checkbox"
                    checked={extractLyrics}
                    onChange={(e) => setExtractLyrics(e.target.checked)}
                  />
                  {st("upload.extractLyrics")}
                </label>
                <label className="flex items-center gap-2 text-osap-ink">
                  <input
                    type="checkbox"
                    checked={visualVerify}
                    onChange={(e) => setVisualVerify(e.target.checked)}
                  />
                  {st("upload.visualVerify")}
                </label>
                <label
                  className="flex items-center gap-2 text-osap-ink"
                  title={st("upload.forceReconvertTitle")}
                >
                  <input
                    type="checkbox"
                    checked={forceReconvert}
                    onChange={(e) => setForceReconvert(e.target.checked)}
                  />
                  {st("upload.forceReconvert")}
                </label>
                {file && user ? (
                  <label className="flex items-start gap-2 text-osap-ink">
                    <input
                      type="checkbox"
                      checked={publishPdfAllowed}
                      onChange={(e) => setPublishPdfAllowed(e.target.checked)}
                      className="mt-0.5"
                    />
                    <span>{st("upload.publishAllowed")}</span>
                  </label>
                ) : null}
              </div>
            </details>
          ) : null}

          {error ? (
            <p className="rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-xs text-red-700">
              {error}
            </p>
          ) : null}

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="submit"
              disabled={submitting || isConverting || (!file && !(sourceMode === "pdf" && catalogPdfUrl))}
              className="w-full rounded-lg bg-osap-accent px-4 py-2 text-xs font-semibold text-white hover:opacity-95 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {submitting
                ? sourceMode === "pdf"
                  ? st("upload.submittingPdf")
                  : st("upload.submittingXml")
                : isConverting
                  ? st("upload.converting")
                  : sourceMode === "pdf"
                    ? st("upload.submitPdf")
                    : st("upload.submitXml")}
            </button>
            {isConverting && activeJob ? (
              <button
                type="button"
                disabled={cancelling}
                onClick={() => void handleCancelJob(activeJob.job_id)}
                className="w-full rounded-lg border border-red-300 bg-red-50 px-3 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-100 disabled:opacity-50"
              >
                {cancelling ? st("upload.cancelling") : st("upload.cancel")}
              </button>
            ) : null}
          </div>
        </form>

        {/* Columna derecha (~65%): Resultado y taller */}
        <section className="space-y-4 rounded-xl border border-osap-border bg-osap-surface p-4 shadow-sm lg:col-span-8">
          {!activeJob ? (
            <div className="flex min-h-[260px] flex-col items-center justify-center rounded-lg border border-dashed border-osap-border bg-osap-bg/40 p-6 text-center">
              <p className="font-display text-base font-semibold text-osap-ink">
                {st("empty.title")}
              </p>
              <p className="mt-1 max-w-md text-xs text-osap-muted">
                {st("empty.subtitle")}
              </p>
            </div>
          ) : (
            <>
              {/* Barra de resumen compacta */}
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-osap-border pb-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="truncate font-display text-base font-semibold text-osap-ink">
                      {activeJob.filename}
                    </h2>
                    <span className="rounded-full bg-osap-accent-soft px-2 py-0.5 text-[11px] font-semibold text-osap-accent">
                      {activeJob.status === "queued"
                        ? st("job.queued")
                        : activeJob.status === "running"
                          ? st("job.running", { done: activeJob.pages_done, total: activeJob.pages_total || "?" })
                          : activeJob.status === "ready"
                            ? st("job.ready")
                            : activeJob.status === "cancelled"
                              ? st("job.cancelled")
                              : st("job.failed")}
                    </span>
                    {activeJob.summary?.edited ? (
                      <span className="rounded-full bg-sky-100 px-2 py-0.5 text-[11px] font-semibold text-sky-800">
                        {st("job.edited")}
                      </span>
                    ) : null}
                  </div>
                  {activeJob.status === "ready" && activeJob.summary ? (
                    <p className="mt-1 text-xs text-osap-muted">
                      {st("job.parts")} <strong>{activeParts ?? "—"}</strong> · {st("job.measures")}{" "}
                      <strong>{activeMeasures ?? "—"}</strong> · {st("job.rhythm")}{" "}
                      <strong>{activeRhythm ?? "—"}%</strong>
                      {activeLyrics ? (
                        <>
                          {" "}
                          · {st("job.lyrics")} <strong>{activeLyrics}</strong>
                        </>
                      ) : null}
                      {activeJob.summary.visual_verification ? (
                        <>
                          {" "}
                          · {st("job.suspicious")}{" "}
                          <strong>
                            {activeJob.summary.visual_verification.suspicious_measures ?? 0}/
                            {activeJob.summary.visual_verification.checked_measures ?? 0}
                          </strong>
                        </>
                      ) : null}
                    </p>
                  ) : null}
                  <div className="mt-2">
                    <input
                      type="text"
                      value={jobNotes[activeJob.job_id] ?? ""}
                      onChange={(e) => setJobNote(activeJob.job_id, e.target.value)}
                      placeholder={st("job.notePlaceholder")}
                      className="w-full max-w-lg rounded-md border border-osap-border/80 bg-osap-bg/70 px-2.5 py-1 text-xs text-osap-ink placeholder:text-osap-muted/70 focus:border-osap-accent focus:outline-none"
                    />
                  </div>
                </div>

                {activeJob.status === "ready" ? (
                  <button
                    type="button"
                    onClick={() => openInMuseEncore(activeJob.job_id, activeJob.filename, activeJob.view_token, false)}
                    className="shrink-0 rounded-lg bg-osap-accent px-3.5 py-1.5 text-xs font-semibold text-white hover:opacity-95"
                  >
                    {st("job.openEditor")}
                  </button>
                ) : null}
              </div>

              {/* Progreso si está en curso */}
              {activeJob.status === "queued" || activeJob.status === "running" ? (
                <div className="space-y-2 py-2">
                  <div className="h-2 w-full overflow-hidden rounded-full bg-osap-bg">
                    <div
                      className="h-full bg-osap-accent transition-all"
                      style={{
                        width:
                          activeJob.pages_total > 0
                            ? `${Math.max(8, Math.round((activeJob.pages_done / activeJob.pages_total) * 100))}%`
                            : "18%",
                      }}
                    />
                  </div>
                  <p className="text-xs text-osap-muted">
                    {st("job.progressHint")}
                  </p>
                </div>
              ) : null}

              {activeJob.status === "failed" ? (
                <p className="rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-xs text-red-700">
                  {activeJob.error ?? st("job.failedDefault")}
                </p>
              ) : null}

              {jobActionNotice ? (
                <p className="rounded-lg border border-sky-200 bg-sky-50 px-3 py-1.5 text-xs text-sky-900">
                  {jobActionNotice}
                </p>
              ) : null}

              {/* Subpestañas internas del taller */}
              {activeJob.status === "ready" ? (
                <>
                  <div className="flex flex-wrap gap-1 border-b border-osap-border text-xs font-semibold">
                    {(
                      [
                        { id: "files", label: st("tab.files") },
                        { id: "review", label: st("tab.review") },
                        { id: "arrange", label: st("tab.arrange") },
                        { id: "audio", label: st("tab.audio") },
                      ] as const
                    ).map((t) => (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => setStudioTab(t.id)}
                        className={`-mb-px border-b-2 px-3.5 py-2 transition ${
                          studioTab === t.id
                            ? "border-osap-accent text-osap-accent"
                            : "border-transparent text-osap-muted hover:text-osap-ink"
                        }`}
                      >
                        {t.label}
                      </button>
                    ))}
                  </div>

                  {/* SUBPESTAÑA 1: Archivos y revisión */}
                  {studioTab === "files" ? (
                    <div className="space-y-3">
                      {activeJob.summary?.deep_study?.recommended && !activeJob.summary.deep_study.applied ? (
                        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-950">
                          <span>
                            <strong>{st("files.deepStudyTitle")}</strong> {activeJob.summary.deep_study.reason} (~
                            {Math.max(1, Math.round(activeJob.summary.deep_study.estimated_seconds / 60))} min).
                          </span>
                          <button
                            type="button"
                            disabled={deepStudyBusy}
                            onClick={() => void handleLaunchDeepStudy(activeJob.job_id)}
                            className="rounded-lg bg-amber-700 px-3 py-1 font-semibold text-white hover:bg-amber-800 disabled:opacity-60"
                          >
                            {deepStudyBusy ? st("files.deepStudyLaunching") : st("files.deepStudyLaunch")}
                          </button>
                        </div>
                      ) : null}

                      {/* Fila 1: Original */}
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="w-36 shrink-0 text-[11px] font-semibold uppercase tracking-wide text-osap-muted">
                          {st("files.original")}
                        </span>
                        <button
                          type="button"
                          onClick={() => openInMuseEncore(activeJob.job_id, activeJob.filename, activeJob.view_token, false)}
                          className="rounded-lg bg-osap-accent px-3 py-1.5 text-xs font-semibold text-white hover:opacity-95"
                        >
                          {st("files.openEditor")}
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            downloadDirectOrBlob(
                              `/api/v1/omr/jobs/${encodeURIComponent(activeJob.job_id)}/musicxml?download=1`,
                              "application/xml; charset=utf-8",
                              `${stripScoreExt(activeJob.filename)}${activeJob.summary?.edited ? "_editado" : ""}.musicxml`,
                              activeJob.view_token,
                            )
                          }
                          className="rounded-lg border border-osap-border bg-osap-bg px-3 py-1.5 text-xs font-semibold text-osap-ink hover:border-osap-accent"
                        >
                          {st("files.downloadXml")}
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            downloadDirectOrBlob(
                              `/api/v1/omr/jobs/${encodeURIComponent(activeJob.job_id)}/rendered-pdf?download=1`,
                              "application/pdf",
                              `${stripScoreExt(activeJob.filename)}${activeJob.summary?.edited ? "_editado" : ""}.pdf`,
                              activeJob.view_token,
                            )
                          }
                          className="rounded-lg border border-osap-border bg-osap-bg px-3 py-1.5 text-xs font-semibold text-osap-ink hover:border-osap-accent"
                        >
                          {st("files.downloadPdf")}
                        </button>
                      </div>

                      {/* Fila 2: Entera (sin saltos) */}
                      <div className="flex flex-wrap items-center gap-2 border-t border-osap-border/60 pt-2.5">
                        <span className="w-36 shrink-0 text-[11px] font-semibold uppercase tracking-wide text-indigo-800">
                          {st("files.unrolled")}
                        </span>
                        <button
                          type="button"
                          onClick={() => openInMuseEncore(activeJob.job_id, activeJob.filename, activeJob.view_token, true)}
                          title={st("files.unrolledTitle")}
                          className="rounded-lg border border-indigo-600 bg-indigo-50 px-3 py-1.5 text-xs font-semibold text-indigo-900 hover:bg-indigo-100"
                        >
                          {st("files.openEditor")}
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            downloadDirectOrBlob(
                              `/api/v1/omr/jobs/${encodeURIComponent(activeJob.job_id)}/unrolled-musicxml?download=1`,
                              "application/xml; charset=utf-8",
                              `${stripScoreExt(activeJob.filename)}_entera.musicxml`,
                              activeJob.view_token,
                            )
                          }
                          className="rounded-lg border border-indigo-300 bg-osap-bg px-3 py-1.5 text-xs font-semibold text-indigo-900 hover:border-indigo-600"
                        >
                          {st("files.downloadXml")}
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            downloadDirectOrBlob(
                              `/api/v1/omr/jobs/${encodeURIComponent(activeJob.job_id)}/unrolled-pdf?download=1`,
                              "application/pdf",
                              `${stripScoreExt(activeJob.filename)}_entera.pdf`,
                              activeJob.view_token,
                            )
                          }
                          className="rounded-lg border border-indigo-300 bg-osap-bg px-3 py-1.5 text-xs font-semibold text-indigo-900 hover:border-indigo-600"
                        >
                          {st("files.downloadPdf")}
                        </button>
                      </div>

                      {/* Fila 3: Revisión y guardado */}
                      {!isDirectXmlImport || user ? (
                        <div className="flex flex-wrap items-center gap-2 border-t border-osap-border/60 pt-2.5">
                          <span className="w-36 shrink-0 text-[11px] font-semibold uppercase tracking-wide text-osap-muted">
                            {st("files.reviewAndSave")}
                          </span>
                          {!isDirectXmlImport ? (
                            <button
                              type="button"
                              onClick={() => {
                                if (activeJob.view_token) {
                                  window.open(
                                    `/api/v1/omr/jobs/${encodeURIComponent(activeJob.job_id)}/visual-diff?vt=${encodeURIComponent(activeJob.view_token)}`,
                                    "_blank",
                                    "noopener",
                                  );
                                } else {
                                  void openProtectedBlob(
                                    `/api/v1/omr/jobs/${encodeURIComponent(activeJob.job_id)}/visual-diff`,
                                    "text/html; charset=utf-8",
                                  );
                                }
                              }}
                              className="rounded-lg border border-osap-accent px-3 py-1.5 text-xs font-semibold text-osap-accent hover:bg-osap-accent-soft"
                            >
                              {st("files.visualDiff")}
                            </button>
                          ) : null}
                          {user ? (
                            <>
                              <button
                                type="button"
                                disabled={savePrivateBusy}
                                onClick={() => void handleSavePrivate(activeJob.job_id)}
                                className="rounded-lg border border-sky-600 bg-sky-50 px-3 py-1.5 text-xs font-semibold text-sky-900 hover:bg-sky-100 disabled:opacity-60"
                              >
                                {activeJob.summary?.saved_private
                                  ? st("files.savedPrivate")
                                  : savePrivateBusy
                                    ? st("files.savingPrivate")
                                    : st("files.savePrivate")}
                              </button>
                              <button
                                type="button"
                                onClick={() => setChorusPublishOpen((v) => !v)}
                                className="rounded-lg border border-teal-700 bg-teal-50 px-3 py-1.5 text-xs font-semibold text-teal-900 hover:bg-teal-100"
                              >
                                📤 {st("chorus.publishBtn")}
                              </button>
                              <button
                                type="button"
                                onClick={() => openContributePanel(activeJob)}
                                className="rounded-lg border border-emerald-600 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100"
                              >
                                {st("files.contribute")}
                              </button>
                            </>
                          ) : null}
                        </div>
                      ) : null}

                      {user && chorusPublishOpen ? (
                        <ChorusPublishPanel
                          jobId={activeJob.job_id}
                          filename={activeJob.filename}
                          viewToken={activeJob.view_token}
                          preferredSpaceId={chorusSpaceParam}
                          preferredGroupId={chorusGroupParam}
                          onClose={() => setChorusPublishOpen(false)}
                        />
                      ) : null}

                      {user && contribOpen ? (
                        <form
                          onSubmit={(e) => void handleSubmitContribution(e)}
                          className="space-y-3 rounded-lg border border-emerald-200 bg-emerald-50/40 p-3.5 text-xs"
                        >
                          <div className="flex items-center justify-between">
                            <h4 className="font-semibold text-osap-ink">
                              Aportar esta partitura a OpenMusicRepository
                            </h4>
                            <button
                              type="button"
                              onClick={() => setContribOpen(false)}
                              className="text-osap-muted hover:text-osap-ink"
                            >
                              Cerrar
                            </button>
                          </div>
                          <div className="flex gap-3">
                            <label className="flex items-center gap-1.5 font-medium">
                              <input
                                type="radio"
                                checked={contribMode === "existing"}
                                onChange={() => setContribMode("existing")}
                              />
                              Obra existente en OSAP
                            </label>
                            <label className="flex items-center gap-1.5 font-medium">
                              <input
                                type="radio"
                                checked={contribMode === "new"}
                                onChange={() => setContribMode("new")}
                              />
                              Proponer obra nueva
                            </label>
                          </div>
                          {contribMode === "existing" ? (
                            <input
                              type="text"
                              value={contribWorkId}
                              onChange={(e) => setContribWorkId(e.target.value)}
                              placeholder="ID de obra en OSAP (p. ej. 264)"
                              className="w-full rounded border border-osap-border bg-white px-2.5 py-1.5 text-xs"
                            />
                          ) : (
                            <div className="grid gap-2 sm:grid-cols-2">
                              <input
                                type="text"
                                value={contribTitle}
                                onChange={(e) => setContribTitle(e.target.value)}
                                placeholder="Título de la obra *"
                                className="rounded border border-osap-border bg-white px-2.5 py-1.5 text-xs"
                              />
                              <input
                                type="text"
                                value={contribComposer}
                                onChange={(e) => setContribComposer(e.target.value)}
                                placeholder="Compositor (opcional)"
                                className="rounded border border-osap-border bg-white px-2.5 py-1.5 text-xs"
                              />
                            </div>
                          )}
                          <div className="grid gap-2 sm:grid-cols-2">
                            <select
                              value={contribRights}
                              onChange={(e) => setContribRights(e.target.value)}
                              className="rounded border border-osap-border bg-white px-2.5 py-1.5 text-xs"
                            >
                              <option value="">— Declaración de derechos * —</option>
                              <option value="public_domain">Obra de dominio público</option>
                              <option value="own_creation">Creación propia</option>
                              <option value="licensed">Licencia abierta identificada</option>
                              <option value="authorized_by_holder">Autorización del titular</option>
                              <option value="external_source">Fuente externa</option>
                              <option value="unknown_pending">Derechos pendientes de comprobar</option>
                            </select>
                            <select
                              value={contribResourceKind}
                              onChange={(e) => setContribResourceKind(e.target.value)}
                              className="rounded border border-osap-border bg-white px-2.5 py-1.5 text-xs"
                            >
                              <option value="transcription">Transcripción (PDF → MusicXML)</option>
                              <option value="edition">Edición moderna</option>
                              <option value="arrangement">Arreglo</option>
                              <option value="adaptation">Adaptación</option>
                              <option value="score">Partitura general</option>
                              <option value="parts">Particellas</option>
                            </select>
                          </div>
                          <div className="grid gap-2 sm:grid-cols-2">
                            <select
                              value={contribLicense}
                              onChange={(e) => setContribLicense(e.target.value)}
                              className="rounded border border-osap-border bg-white px-2.5 py-1.5 text-xs"
                            >
                              <option value="PD">Dominio público (PD)</option>
                              <option value="CC0">CC0</option>
                              <option value="CC-BY">CC-BY</option>
                              <option value="CC-BY-SA">CC-BY-SA</option>
                            </select>
                            <input
                              type="text"
                              value={contribSource}
                              onChange={(e) => setContribSource(e.target.value)}
                              placeholder="URL o referencia de origen (opcional)"
                              className="rounded border border-osap-border bg-white px-2.5 py-1.5 text-xs"
                            />
                          </div>
                          <label className="flex items-center gap-2">
                            <input
                              type="checkbox"
                              checked={contribIncludePdf}
                              onChange={(e) => setContribIncludePdf(e.target.checked)}
                            />
                            <span>Adjuntar también el PDF original (declaro tener autorización)</span>
                          </label>
                          {contribError ? (
                            <p className="rounded border border-red-200 bg-red-50 px-2.5 py-1.5 text-red-700">
                              {contribError}
                            </p>
                          ) : null}
                          {contribSuccessId ? (
                            <p className="rounded border border-emerald-300 bg-emerald-100 px-2.5 py-1.5 text-emerald-900">
                              Aportación <strong>#{contribSuccessId}</strong> enviada ({contribFilesCount} ficheros).{" "}
                              <Link to="/mis/aportaciones" className="font-semibold underline">
                                Ver en Mis aportaciones
                              </Link>
                              .
                            </p>
                          ) : null}
                          <button
                            type="submit"
                            disabled={contribBusy}
                            className="rounded-lg bg-emerald-700 px-3.5 py-1.5 font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"
                          >
                            {contribBusy ? "Enviando…" : "Enviar aportación a revisión"}
                          </button>
                        </form>
                      ) : null}

                      {!user ? (
                        <p className="text-[11px] text-osap-muted">
                          {st("files.anonHint1")}{" "}
                          <Link to="/cuenta" className="font-semibold text-osap-accent underline">
                            {st("files.anonSignIn")}
                          </Link>{" "}
                          {st("files.anonHint2")}
                        </p>
                      ) : null}
                    </div>
                  ) : null}

                  {/* SUBPESTAÑA 2: Revisar partitura (auditoría musical inteligente) */}
                  {studioTab === "review" ? (
                    <div className="space-y-3 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="text-osap-muted">
                          {st("review.intro", { file: activeJob.filename })}
                        </p>
                        <label className="flex items-center gap-1.5 text-osap-ink">
                          <input
                            type="checkbox"
                            checked={reviewClassical}
                            onChange={(e) => setReviewClassical(e.target.checked)}
                          />
                          {st("review.classical")}
                        </label>
                      </div>

                      {reviewLoading ? (
                        <p className="text-osap-muted">{st("review.loading")}</p>
                      ) : reviewError ? (
                        <p className="rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-red-700">
                          {reviewError}
                        </p>
                      ) : reviewData ? (
                        <>
                          {/* Perfil musical y tesituras */}
                          <div className="grid gap-2.5 rounded-lg border border-osap-border bg-osap-bg/60 p-3 sm:grid-cols-2">
                            <div className="space-y-1">
                              <p className="font-semibold text-osap-ink">
                                {st("review.health")}{" "}
                                <span
                                  className={
                                    reviewData.health_score >= 85
                                      ? "text-emerald-700"
                                      : reviewData.health_score >= 60
                                        ? "text-amber-700"
                                        : "text-red-700"
                                  }
                                >
                                  {reviewData.health_score}%
                                </span>
                              </p>
                              <p className="text-osap-muted">
                                {st("review.key")} <strong>{reviewData.key}</strong> · {st("review.meter")}{" "}
                                <strong>{reviewData.meter}</strong> · {st("review.tempo")} <strong>{reviewData.bpm} bpm</strong> ·{" "}
                                {st("review.duration")} <strong>{Math.floor(reviewData.duration_s / 60)}:{String(Math.round(reviewData.duration_s % 60)).padStart(2, "0")}</strong>
                              </p>
                            </div>
                            <div className="space-y-1">
                              <p className="font-semibold text-osap-ink">{st("review.ranges")}</p>
                              <div className="flex flex-wrap gap-1.5">
                                {reviewData.parts.map((p) => (
                                  <span
                                    key={p.part_index}
                                    className="rounded border border-osap-border bg-osap-surface px-2 py-0.5 text-[11px]"
                                  >
                                    <strong>{p.part_name}:</strong> {p.min_note}–{p.max_note}
                                  </span>
                                ))}
                              </div>
                            </div>
                          </div>

                          {/* Mapa de confianza de 3 ejes (óptico, rítmico, armónico) + navegación de sospechosos */}
                          {confidenceMap && confidenceMap.measures.length > 0 ? (() => {
                            const visibleParts =
                              confidenceVoice === "all"
                                ? confidenceMap.parts
                                : confidenceMap.parts.filter((p) => p.part_index === confidenceVoice);
                            const suspiciousList = confidenceMap.measures.filter(
                              (m) =>
                                m.level !== "green" &&
                                (confidenceVoice === "all" || m.part_index === confidenceVoice),
                            );
                            const currentIdx = selectedCellKey
                              ? suspiciousList.findIndex((m) => `${m.part_index}:${m.measure}` === selectedCellKey)
                              : -1;
                            const activeCell = selectedCellKey
                              ? confidenceMap.measures.find((m) => `${m.part_index}:${m.measure}` === selectedCellKey) ?? null
                              : null;

                            const jumpSuspicious = (delta: number) => {
                              if (suspiciousList.length === 0) return;
                              const nextIdx =
                                currentIdx < 0
                                  ? 0
                                  : (currentIdx + delta + suspiciousList.length) % suspiciousList.length;
                              const target = suspiciousList[nextIdx];
                              if (target) setSelectedCellKey(`${target.part_index}:${target.measure}`);
                            };

                            const dot = (lv: "green" | "yellow" | "red" | null) =>
                              lv === "red" ? "🔴" : lv === "yellow" ? "🟡" : lv === "green" ? "🟢" : "⚪";

                            return (
                              <div className="space-y-2.5 rounded-lg border border-osap-border bg-osap-surface p-3">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <div>
                                    <p className="font-semibold text-osap-ink">
                                      {st("review.confMapTitle")}
                                    </p>
                                    <p className="text-[11px] text-osap-muted">
                                      🟢 {confidenceMap.counts.green} OK · 🟡 {confidenceMap.counts.yellow} · 🔴{" "}
                                      {confidenceMap.counts.red}
                                      {"  |  "}
                                      {confidenceMap.axes_summary.optical.available
                                        ? `${st("review.optical")} 🔴${confidenceMap.axes_summary.optical.red} · `
                                        : ""}
                                      {st("review.rhythmAxis")} 🔴{confidenceMap.axes_summary.rhythm.red} · {st("review.harmonicAxis")} 🔴
                                      {confidenceMap.axes_summary.harmonic.red}
                                    </p>
                                  </div>
                                  {suspiciousList.length > 0 ? (
                                    <div className="flex items-center gap-1.5">
                                      <button
                                        type="button"
                                        onClick={() => jumpSuspicious(-1)}
                                        className="rounded-md border border-osap-border bg-osap-bg px-2 py-1 text-[11px] font-semibold text-osap-ink hover:border-osap-accent"
                                      >
                                        ←
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => jumpSuspicious(1)}
                                        className="rounded-md bg-purple-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-purple-700"
                                      >
                                        {st("review.nextSuspicious", {
                                          pos: currentIdx >= 0 ? `${currentIdx + 1}/${suspiciousList.length}` : suspiciousList.length,
                                        })}
                                      </button>
                                    </div>
                                  ) : (
                                    <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-800">
                                      {st("review.allGreen")}
                                    </span>
                                  )}
                                </div>

                                {/* Filtro por cuerda individual */}
                                {confidenceMap.parts.length > 1 ? (
                                  <div className="flex flex-wrap items-center gap-1">
                                    <button
                                      type="button"
                                      onClick={() => setConfidenceVoice("all")}
                                      className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
                                        confidenceVoice === "all"
                                          ? "bg-osap-accent text-white"
                                          : "border border-osap-border bg-osap-bg text-osap-muted hover:text-osap-ink"
                                      }`}
                                    >
                                      {st("review.allVoices")}
                                    </button>
                                    {confidenceMap.parts.map((p) => (
                                      <button
                                        key={p.part_index}
                                        type="button"
                                        onClick={() => setConfidenceVoice(p.part_index)}
                                        className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
                                          confidenceVoice === p.part_index
                                            ? "bg-osap-accent text-white"
                                            : "border border-osap-border bg-osap-bg text-osap-muted hover:text-osap-ink"
                                        }`}
                                      >
                                        {p.part_name}
                                        {p.red > 0 ? ` 🔴${p.red}` : p.yellow > 0 ? ` 🟡${p.yellow}` : " 🟢"}
                                      </button>
                                    ))}
                                  </div>
                                ) : null}

                                {/* Cuadrícula visual de confianza por cuerda */}
                                <div className="max-h-[190px] space-y-1.5 overflow-auto pr-1">
                                  {visibleParts.map((p) => {
                                    const rowCells = confidenceMap.measures.filter((m) => m.part_index === p.part_index);
                                    return (
                                      <div key={p.part_index} className="flex items-start gap-2">
                                        <span className="w-24 shrink-0 truncate pt-0.5 text-[11px] font-semibold text-osap-ink">
                                          {p.part_name}
                                        </span>
                                        <div className="flex flex-wrap gap-1">
                                          {rowCells.map((cell) => {
                                            const key = `${cell.part_index}:${cell.measure}`;
                                            const isSel = key === selectedCellKey;
                                            const bg =
                                              cell.level === "red"
                                                ? "bg-red-500 text-white"
                                                : cell.level === "yellow"
                                                  ? "bg-amber-400 text-amber-950"
                                                  : "bg-emerald-500/85 text-white";
                                            return (
                                              <button
                                                key={key}
                                                type="button"
                                                onClick={() => setSelectedCellKey(key)}
                                                title={`${cell.part_name} · Compás ${cell.measure}${cell.optical_score != null ? ` · Óptico ${cell.optical_score}%` : ""}${cell.reasons.length ? ` — ${cell.reasons[0]}` : " — OK"}`}
                                                className={`flex h-5 min-w-[22px] items-center justify-center rounded px-1 text-[10px] font-bold transition ${bg} ${
                                                  isSel ? "ring-2 ring-purple-700 ring-offset-1" : "opacity-90 hover:opacity-100"
                                                }`}
                                              >
                                                {cell.measure}
                                              </button>
                                            );
                                          })}
                                        </div>
                                      </div>
                                    );
                                  })}
                                </div>

                                {/* Ficha del compás seleccionado */}
                                {activeCell ? (
                                  <div className="rounded-lg border border-purple-200 bg-purple-50/70 p-2.5 text-[11px]">
                                    <div className="flex flex-wrap items-center justify-between gap-2">
                                      <span className="font-semibold text-purple-950">
                                        {dot(activeCell.level)} {activeCell.part_name} · Compás {activeCell.measure}
                                      </span>
                                      <div className="flex flex-wrap items-center gap-2">
                                        {activeCell.optical !== null ? (
                                          <span>
                                            Óptico: {dot(activeCell.optical)}{" "}
                                            <strong>{activeCell.optical_score ?? "—"}%</strong>
                                          </span>
                                        ) : null}
                                        <span>Rítmico: {dot(activeCell.rhythm)}</span>
                                        <span>Armónico: {dot(activeCell.harmonic)}</span>
                                        <button
                                          type="button"
                                          disabled={clipLoading}
                                          onClick={async () => {
                                            setClipLoading(true);
                                            try {
                                              const vtQs = activeJob.view_token ? `&vt=${encodeURIComponent(activeJob.view_token)}` : "";
                                              const r = await fetch(
                                                `/api/v1/omr/jobs/${encodeURIComponent(activeJob.job_id)}/measure-audio?measure=${activeCell.measure}&part_index=${activeCell.part_index}&mode=focus&context=1${vtQs}`,
                                                { headers: authHeaders(token) },
                                              );
                                              if (r.ok) {
                                                const blob = await r.blob();
                                                setClipAudioUrl((prev) => {
                                                  if (prev) URL.revokeObjectURL(prev);
                                                  return URL.createObjectURL(blob);
                                                });
                                              }
                                            } finally {
                                              setClipLoading(false);
                                            }
                                          }}
                                          className="rounded bg-purple-600 px-2 py-0.5 font-semibold text-white hover:bg-purple-700 disabled:opacity-50"
                                          title="Escuchar compás anterior, actual y siguiente con esta voz destacada"
                                        >
                                          {clipLoading ? "…" : "▶ Escuchar (±1)"}
                                        </button>
                                        <button
                                          type="button"
                                          disabled={clipLoading}
                                          onClick={async () => {
                                            setClipLoading(true);
                                            try {
                                              const vtQs = activeJob.view_token ? `&vt=${encodeURIComponent(activeJob.view_token)}` : "";
                                              const r = await fetch(
                                                `/api/v1/omr/jobs/${encodeURIComponent(activeJob.job_id)}/measure-audio?measure=${activeCell.measure}&part_index=${activeCell.part_index}&mode=solo&context=1${vtQs}`,
                                                { headers: authHeaders(token) },
                                              );
                                              if (r.ok) {
                                                const blob = await r.blob();
                                                setClipAudioUrl((prev) => {
                                                  if (prev) URL.revokeObjectURL(prev);
                                                  return URL.createObjectURL(blob);
                                                });
                                              }
                                            } finally {
                                              setClipLoading(false);
                                            }
                                          }}
                                          className="rounded border border-purple-300 bg-white px-2 py-0.5 font-semibold text-purple-800 hover:bg-purple-100 disabled:opacity-50"
                                          title="Escuchar solo esta cuerda en compás ±1"
                                        >
                                          ▶ Solo voz
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() =>
                                            openInMuseEncore(
                                              activeJob.job_id,
                                              activeJob.filename,
                                              activeJob.view_token,
                                              false,
                                            )
                                          }
                                          className="font-semibold text-osap-accent hover:underline"
                                        >
                                          Corregir en MuseEncore ↗
                                        </button>
                                        {activeJob.summary?.visual_verification ? (
                                          <a
                                            href={`/api/v1/omr/jobs/${encodeURIComponent(activeJob.job_id)}/visual-diff${activeJob.view_token ? `?vt=${encodeURIComponent(activeJob.view_token)}` : ""}`}
                                            target="_blank"
                                            rel="noreferrer"
                                            className="font-semibold text-purple-700 hover:underline"
                                          >
                                            Ver Diff ↗
                                          </a>
                                        ) : null}
                                      </div>
                                    </div>
                                    {activeCell.reasons.length > 0 ? (
                                      <ul className="mt-1 list-disc pl-4 text-purple-900">
                                        {activeCell.reasons.map((r, ri) => (
                                          <li key={ri}>{r}</li>
                                        ))}
                                      </ul>
                                    ) : (
                                      <p className="mt-0.5 text-emerald-800">
                                        Sin incidencias ópticas, rítmicas ni armónicas en este compás.
                                      </p>
                                    )}
                                    {clipAudioUrl ? (
                                      <audio
                                        key={clipAudioUrl}
                                        src={clipAudioUrl}
                                        controls
                                        autoPlay
                                        className="mt-2 h-8 w-full"
                                      />
                                    ) : null}
                                  </div>
                                ) : null}

                                {/* Paso 6: Informe final de calidad (historial de revisión) */}
                                {confidenceMap.quality_report && confidenceMap.quality_report.length > 0 ? (
                                  <div className="rounded-lg border border-osap-border bg-osap-bg/50 p-2.5">
                                    <p className="mb-1.5 font-semibold text-osap-ink">
                                      Informe de calidad (historial de comprobaciones)
                                    </p>
                                    <div className="divide-y divide-osap-border/60 text-[11px]">
                                      {confidenceMap.quality_report.map((row, idx) => (
                                        <div key={idx} className="flex flex-wrap items-center justify-between gap-2 py-1">
                                          <span className="font-medium text-osap-ink">{row.check}</span>
                                          <span
                                            className={
                                              row.status === "ok"
                                                ? "font-semibold text-emerald-700"
                                                : row.status === "warn"
                                                  ? "font-semibold text-amber-700"
                                                  : row.status === "fail"
                                                    ? "font-semibold text-red-700"
                                                    : "text-osap-muted"
                                            }
                                          >
                                            {row.status === "ok"
                                              ? "🟢 "
                                              : row.status === "warn"
                                                ? "🟡 "
                                                : row.status === "fail"
                                                  ? "🔴 "
                                                  : "⚪ "}
                                            {row.summary}
                                          </span>
                                        </div>
                                      ))}
                                    </div>
                                  </div>
                                ) : null}
                              </div>
                            );
                          })() : null}

                          {/* Filtros de hallazgos */}
                          <div className="flex flex-wrap items-center gap-1.5">
                            {(
                              [
                                { id: "all", label: st("review.filterAll", { n: reviewData.counts.total }) },
                                { id: "error", label: st("review.filterErrors", { n: reviewData.counts.errors }) },
                                { id: "warning", label: st("review.filterWarnings", { n: reviewData.counts.warnings }) },
                                { id: "suggestion", label: st("review.filterSuggestions", { n: reviewData.counts.suggestions }) },
                              ] as const
                            ).map((f) => (
                              <button
                                key={f.id}
                                type="button"
                                onClick={() => setReviewFilter(f.id)}
                                className={`rounded-full px-2.5 py-1 text-[11px] font-semibold transition ${
                                  reviewFilter === f.id
                                    ? "bg-osap-accent text-white"
                                    : "border border-osap-border bg-osap-bg text-osap-muted hover:text-osap-ink"
                                }`}
                              >
                                {f.label}
                              </button>
                            ))}
                          </div>

                          {/* Lista de hallazgos */}
                          {(() => {
                            const visible =
                              reviewFilter === "all"
                                ? reviewData.findings
                                : reviewData.findings.filter((x) => x.severity === reviewFilter);
                            if (visible.length === 0) {
                              return (
                                <p className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-emerald-900">
                                  {st("review.noFindings")}
                                </p>
                              );
                            }
                            return (
                              <div className="max-h-[340px] space-y-2 overflow-y-auto pr-1">
                                {visible.map((f, idx) => (
                                  <div
                                    key={idx}
                                    className={`rounded-lg border px-3 py-2 ${
                                      f.severity === "error"
                                        ? "border-red-200 bg-red-50/70"
                                        : f.severity === "warning"
                                          ? "border-amber-200 bg-amber-50/70"
                                          : "border-osap-border bg-osap-bg/50"
                                    }`}
                                  >
                                    <div className="flex flex-wrap items-center justify-between gap-2">
                                      <span className="font-semibold text-osap-ink">
                                        {f.severity === "error" ? "⛔" : f.severity === "warning" ? "⚠" : "💡"}{" "}
                                        Compás {f.measure} · {f.part} — {f.title}
                                      </span>
                                      <button
                                        type="button"
                                        onClick={() =>
                                          openInMuseEncore(
                                            activeJob.job_id,
                                            activeJob.filename,
                                            activeJob.view_token,
                                            false,
                                          )
                                        }
                                        className="text-[11px] font-semibold text-osap-accent hover:underline"
                                      >
                                        Corregir en MuseEncore ↗
                                      </button>
                                    </div>
                                    <p className="mt-0.5 text-[11px] text-osap-muted">{f.detail}</p>
                                  </div>
                                ))}
                              </div>
                            );
                          })()}
                        </>
                      ) : null}
                    </div>
                  ) : null}

                  {/* SUBPESTAÑA 3: Adaptar y transponer */}
                  {studioTab === "arrange" ? (
                    <div className="space-y-3.5 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-osap-border/60 pb-2">
                        <div className="inline-flex rounded-lg border border-osap-border bg-osap-bg p-0.5">
                          <button
                            type="button"
                            onClick={() => setArrangeMode("creative")}
                            className={`rounded-md px-3 py-1 text-xs font-semibold transition ${
                              arrangeMode === "creative"
                                ? "bg-osap-accent text-white"
                                : "text-osap-muted hover:text-osap-ink"
                            }`}
                          >
                            {st("arrange.tabCreative")}
                          </button>
                          <button
                            type="button"
                            onClick={() => setArrangeMode("classic")}
                            className={`rounded-md px-3 py-1 text-xs font-semibold transition ${
                              arrangeMode === "classic"
                                ? "bg-osap-accent text-white"
                                : "text-osap-muted hover:text-osap-ink"
                            }`}
                          >
                            {st("arrange.tabClassic")}
                          </button>
                        </div>
                      </div>

                      {arrangeMode === "creative" ? (
                        <CreativeArrangerPanel
                          activeJobId={activeJob.job_id}
                          activeFilename={activeJob.filename}
                          activeViewToken={activeJob.view_token}
                          onOpenMuseEncore={(jid, vtok) =>
                            openInMuseEncore(jid, undefined, vtok, false)
                          }
                          onDownloadProposal={(jid, fname, vtok) =>
                            void downloadDirectOrBlob(
                              `/api/v1/omr/jobs/${encodeURIComponent(jid)}/musicxml?download=1`,
                              "application/xml; charset=utf-8",
                              fname,
                              vtok,
                            )
                          }
                          onOpenProposalInStudio={(prop: CreativeProposal, tab) => {
                            if (!prop.job_id) return;
                            const synthetic: OmrJob = {
                              job_id: prop.job_id,
                              filename: prop.filename,
                              view_token: prop.view_token,
                              source_kind: "creative_arrange",
                              pages_spec: null,
                              status: "ready",
                              pages_total: 1,
                              pages_done: 1,
                              estimated_seconds: 0,
                              summary: {
                                parts: prop.parts_count,
                                measures: prop.measures_count,
                              },
                              error: null,
                              created_at: new Date().toISOString(),
                            };
                            selectJobInStudio(synthetic, tab);
                          }}
                          onProposalsCreated={() => {
                            void loadStatusAndJobs();
                          }}
                        />
                      ) : (
                    <form onSubmit={(e) => void handleArrange(e)} className="space-y-3.5 text-xs">
                      <p className="text-osap-muted">
                        {st("arrange.classicIntro", { file: activeJob.filename })}
                      </p>

                      <div className="grid gap-3 sm:grid-cols-3">
                        <div className="sm:col-span-2">
                          <label className="block font-medium text-osap-ink" htmlFor="omr-arrange-preset">
                            {st("arrange.presetLabel")}
                          </label>
                          <select
                            id="omr-arrange-preset"
                            value={arrangePreset}
                            onChange={(e) => setArrangePreset(e.target.value)}
                            className="mt-1 block w-full rounded-lg border border-osap-border bg-osap-bg px-3 py-1.5 text-xs text-osap-ink"
                          >
                            {(["coro", "camara", "orquesta", "teclado"] as const).map((cat) => {
                              const items = presets.filter((p) => p.category === cat);
                              if (items.length === 0) return null;
                              return (
                                <optgroup key={cat} label={CATEGORY_LABELS[cat]}>
                                  {items.map((p) => (
                                    <option key={p.id} value={p.id}>
                                      {p.label}
                                    </option>
                                  ))}
                                </optgroup>
                              );
                            })}
                            {presets.length === 0 ? <option value="satb">Coro mixto SATB (a cappella)</option> : null}
                          </select>
                          {currentPreset ? (
                            <p className="mt-1 text-[11px] text-osap-muted">
                              {currentPreset.description} ·{" "}
                              <span className="font-medium text-osap-ink">
                                {currentPreset.parts_preview.join(" · ")}
                              </span>
                            </p>
                          ) : null}
                        </div>

                        <div>
                          <label className="block font-medium text-osap-ink" htmlFor="omr-arrange-transpose">
                            Transposición (semitonos)
                          </label>
                          <select
                            id="omr-arrange-transpose"
                            value={arrangeTranspose}
                            onChange={(e) => setArrangeTranspose(Number(e.target.value))}
                            className="mt-1 block w-full rounded-lg border border-osap-border bg-osap-bg px-3 py-1.5 text-xs text-osap-ink"
                          >
                            {[
                              { v: -6, l: "-6 (tritono abajo)" },
                              { v: -5, l: "-5 (4ª justa abajo)" },
                              { v: -4, l: "-4 (3ª mayor abajo)" },
                              { v: -3, l: "-3 (3ª menor abajo)" },
                              { v: -2, l: "-2 (1 tono abajo)" },
                              { v: -1, l: "-1 (½ tono abajo)" },
                              { v: 0, l: "0 (tonalidad original)" },
                              { v: 1, l: "+1 (½ tono arriba)" },
                              { v: 2, l: "+2 (1 tono arriba)" },
                              { v: 3, l: "+3 (3ª menor arriba)" },
                              { v: 4, l: "+4 (3ª mayor arriba)" },
                              { v: 5, l: "+5 (4ª justa arriba)" },
                              { v: 6, l: "+6 (tritono arriba)" },
                            ].map((opt) => (
                              <option key={opt.v} value={opt.v}>
                                {opt.l}
                              </option>
                            ))}
                          </select>
                        </div>
                      </div>

                      {["satb", "satb_accomp", "ssa", "ttbb"].includes(arrangePreset) ? (
                        <div className="space-y-1.5">
                          <span className="block font-medium text-osap-ink">
                            Estilo del arreglo coral (borrador editable en MuseEncore)
                          </span>
                          <div className="grid gap-2 sm:grid-cols-2">
                            {CHORAL_STYLE_OPTIONS.map((st) => {
                              const active = arrangeStyle === st.id;
                              return (
                                <button
                                  key={st.id}
                                  type="button"
                                  onClick={() => setArrangeStyle(st.id)}
                                  className={`rounded-lg border px-2.5 py-2 text-left transition ${
                                    active
                                      ? "border-osap-accent bg-osap-accent-soft/40 text-osap-ink"
                                      : "border-osap-border bg-osap-bg text-osap-muted hover:border-osap-accent/60 hover:text-osap-ink"
                                  }`}
                                >
                                  <div className="font-semibold text-osap-ink">{st.label}</div>
                                  <div className="mt-0.5 text-[11px]">{st.hint}</div>
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      ) : null}

                      {arrangeError ? (
                        <p className="rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-red-700">
                          {arrangeError}
                        </p>
                      ) : null}

                      {arrangeResult ? (
                        <div className="space-y-2 rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-2.5 text-emerald-900">
                          <p>
                            <strong>Adaptación generada:</strong> <code>{arrangeResult.filename}</code> ·{" "}
                            {arrangeResult.presetLabel} · {MODE_LABELS[arrangeResult.mode] ?? arrangeResult.mode} ·
                            Tonalidad: <strong>{arrangeResult.key}</strong> · {arrangeResult.parts} partes ·{" "}
                            {arrangeResult.measures} compases.
                          </p>
                          <div className="flex flex-wrap gap-2">
                            {arrangeResult.adaptedJob ? (
                              <>
                                <button
                                  type="button"
                                  onClick={() =>
                                    downloadDirectOrBlob(
                                      `/api/v1/omr/jobs/${encodeURIComponent(arrangeResult.adaptedJob!.job_id)}/musicxml?download=1`,
                                      "application/xml; charset=utf-8",
                                      arrangeResult.filename,
                                      arrangeResult.adaptedJob!.view_token,
                                    )
                                  }
                                  className="rounded-md bg-emerald-700 px-3 py-1 text-xs font-semibold text-white hover:bg-emerald-800"
                                >
                                  ⬇ Descargar .musicxml
                                </button>
                                <button
                                  type="button"
                                  onClick={() => selectJobInStudio(arrangeResult.adaptedJob!, "audio")}
                                  className="rounded-md border border-emerald-700 bg-white px-3 py-1 text-xs font-semibold text-emerald-900 hover:bg-emerald-100"
                                >
                                  ♫ Escuchar esta adaptación
                                </button>
                                <button
                                  type="button"
                                  onClick={() => selectJobInStudio(arrangeResult.adaptedJob!, "files")}
                                  className="rounded-md border border-emerald-700 bg-white px-3 py-1 text-xs font-semibold text-emerald-900 hover:bg-emerald-100"
                                >
                                  Abrir en el taller
                                </button>
                              </>
                            ) : arrangeResult.blobUrl ? (
                              <a
                                href={arrangeResult.blobUrl}
                                download={arrangeResult.filename}
                                className="rounded-md bg-emerald-700 px-3 py-1 text-xs font-semibold text-white hover:bg-emerald-800"
                              >
                                ⬇ Descargar .musicxml
                              </a>
                            ) : null}
                          </div>
                        </div>
                      ) : null}

                      <div className="flex flex-wrap items-center gap-3">
                        <button
                          type="submit"
                          disabled={arranging}
                          className="rounded-lg bg-osap-accent px-4 py-1.5 font-semibold text-white hover:opacity-95 disabled:opacity-50"
                        >
                          {arranging ? st("arrange.generating") : st("arrange.submit")}
                        </button>
                      </div>
                    </form>
                      )}
                    </div>
                  ) : null}

                  {/* SUBPESTAÑA 3: Ensayo (audio coral) */}
                  {studioTab === "audio" ? (
                    <div className="space-y-3 text-xs">
                      <p className="text-osap-muted">
                        {st("audio.intro", { file: activeJob.filename })}
                      </p>
                      <div className="flex flex-wrap items-center gap-2">
                        <select
                          value={audioMode}
                          onChange={(e) => setAudioMode(e.target.value as "tutti" | "focus" | "solo")}
                          className="rounded-lg border border-purple-300 bg-white px-2.5 py-1.5 text-xs"
                        >
                          <option value="tutti">{st("audio.modeTutti")}</option>
                          <option value="focus">{st("audio.modeFocus")}</option>
                          <option value="solo">{st("audio.modeSolo")}</option>
                        </select>
                        {audioMode !== "tutti" ? (
                          <select
                            value={audioPartIdx}
                            onChange={(e) => setAudioPartIdx(Number(e.target.value))}
                            className="rounded-lg border border-purple-300 bg-white px-2.5 py-1.5 text-xs"
                          >
                            {(audioParts ?? [{ part_index: 1, part_name: "Parte 1" }]).map((p) => (
                              <option key={p.part_index} value={p.part_index}>
                                {p.part_name}
                              </option>
                            ))}
                          </select>
                        ) : null}
                        <label className="flex items-center gap-1.5 text-osap-ink">
                          <input
                            type="checkbox"
                            checked={audioUnrolled}
                            onChange={(e) => setAudioUnrolled(e.target.checked)}
                          />
                          {st("audio.unrolled")}
                        </label>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          disabled={audioLoading}
                          onClick={() => void handlePlayAudio(activeJob)}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-purple-700 px-3.5 py-1.5 font-semibold text-white hover:bg-purple-800 disabled:cursor-wait disabled:opacity-70"
                        >
                          {audioLoading ? (
                            <>
                              <span className="inline-block h-3 w-3 animate-spin rounded-full border-2 border-white/40 border-t-white" />
                              {st("audio.generating", { s: audioElapsed })}
                            </>
                          ) : (
                            st("audio.play")
                          )}
                        </button>
                        {audioLoading && audioAbort ? (
                          <button
                            type="button"
                            onClick={() => audioAbort.abort()}
                            className="rounded-lg border border-red-300 bg-white px-3 py-1.5 font-semibold text-red-700 hover:bg-red-50"
                          >
                            {st("audio.cancel")}
                          </button>
                        ) : null}
                        <button
                          type="button"
                          disabled={audioLoading || videoBusy !== null}
                          onClick={() =>
                            downloadDirectOrBlob(
                              buildAudioUrl(activeJob, true),
                              "audio/mpeg",
                              `${stripScoreExt(activeJob.filename)}_${audioMode}.mp3`,
                            )
                          }
                          className="rounded-lg border border-purple-400 bg-white px-3 py-1.5 font-semibold text-purple-900 hover:bg-purple-100 disabled:opacity-50"
                        >
                          {st("audio.downloadMp3")}
                        </button>
                        <button
                          type="button"
                          disabled={audioLoading || videoBusy !== null}
                          onClick={() => void handleDownloadVideo(activeJob, "single")}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-600 bg-indigo-50 px-3 py-1.5 font-semibold text-indigo-900 hover:bg-indigo-100 disabled:cursor-wait disabled:opacity-60"
                        >
                          {videoBusy === "single" ? (
                            <>
                              <span className="inline-block h-3 w-3 animate-spin rounded-full border-2 border-indigo-300 border-t-indigo-700" />
                              {st("audio.videoMp4Busy", { s: videoElapsed })}
                            </>
                          ) : (
                            st("audio.videoMp4")
                          )}
                        </button>
                        <button
                          type="button"
                          disabled={audioLoading || videoBusy !== null}
                          onClick={() => void handleDownloadVideo(activeJob, "pack")}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-600 bg-emerald-50 px-3 py-1.5 font-semibold text-emerald-900 hover:bg-emerald-100 disabled:cursor-wait disabled:opacity-60"
                        >
                          {videoBusy === "pack" ? (
                            <>
                              <span className="inline-block h-3 w-3 animate-spin rounded-full border-2 border-emerald-300 border-t-emerald-700" />
                              {st("audio.videoPackBusy", { s: videoElapsed })}
                            </>
                          ) : (
                            st("audio.videoPack")
                          )}
                        </button>
                      </div>

                      {videoBusy !== null ? (
                        <div className="flex items-center gap-2 rounded-md border border-indigo-300 bg-indigo-50/70 px-3 py-2 text-indigo-950">
                          <span className="inline-block h-3.5 w-3.5 shrink-0 animate-spin rounded-full border-2 border-indigo-300 border-t-indigo-700" />
                          <span>
                            {videoBusy === "pack"
                              ? st("audio.videoPackMsg", { s: videoElapsed })
                              : st("audio.videoSingleMsg", { s: videoElapsed })}
                          </span>
                        </div>
                      ) : null}

                      {audioLoading ? (
                        <div className="flex items-center gap-2 rounded-md border border-purple-300 bg-purple-50/70 px-3 py-2 text-purple-900">
                          <span className="inline-block h-3.5 w-3.5 shrink-0 animate-spin rounded-full border-2 border-purple-300 border-t-purple-700" />
                          <span>{st("audio.audioBusyMsg", { s: audioElapsed })}</span>
                        </div>
                      ) : null}
                      {audioError ? (
                        <p className="rounded-md border border-red-300 bg-red-50 px-3 py-1.5 text-red-700">
                          {audioError}
                        </p>
                      ) : null}
                      {audioSrc ? (
                        <audio ref={audioRef} key={audioSrc} controls autoPlay src={audioSrc} className="w-full" />
                      ) : null}

                      {/* Visor de partitura con cursor deslizante sincronizado */}
                      <div className="space-y-2 border-t border-osap-border/60 pt-2.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <label className="flex items-center gap-1.5 font-medium text-osap-ink">
                            <input
                              type="checkbox"
                              checked={showSyncScore}
                              onChange={(e) => setShowSyncScore(e.target.checked)}
                            />
                            {st("audio.showSyncScore")}
                          </label>
                          {showSyncScore ? (
                            <div className="flex flex-wrap items-center gap-2">
                              <div className="inline-flex rounded-md border border-osap-border bg-osap-bg p-0.5 text-[11px]">
                                <button
                                  type="button"
                                  onClick={() => setScoreLayout("ribbon")}
                                  className={`rounded px-2 py-0.5 font-medium transition ${
                                    scoreLayout === "ribbon"
                                      ? "bg-purple-600 text-white"
                                      : "text-osap-muted hover:text-osap-ink"
                                  }`}
                                >
                                  {st("audio.layoutRibbon")}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setScoreLayout("pages")}
                                  className={`rounded px-2 py-0.5 font-medium transition ${
                                    scoreLayout === "pages"
                                      ? "bg-purple-600 text-white"
                                      : "text-osap-muted hover:text-osap-ink"
                                  }`}
                                >
                                  {st("audio.layoutPages")}
                                </button>
                              </div>
                              {scoreSvg && scoreSvg.measures.length > 0 ? (
                                <div className="inline-flex items-center gap-1 text-[11px]">
                                  <input
                                    type="number"
                                    min={1}
                                    max={scoreSvg.measures[scoreSvg.measures.length - 1]?.number ?? 999}
                                    value={jumpMeasureInput}
                                    onChange={(e) => setJumpMeasureInput(e.target.value)}
                                    onKeyDown={(e) => {
                                      if (e.key === "Enter") {
                                        e.preventDefault();
                                        const num = parseInt(jumpMeasureInput, 10);
                                        const target = scoreSvg.measures.find((x) => x.number === num);
                                        if (target && audioRef.current) {
                                          audioRef.current.currentTime = target.start_s;
                                          setCurrentMeasureNum(target.number);
                                        }
                                      }
                                    }}
                                    placeholder={st("audio.jumpPlaceholder")}
                                    className="w-20 rounded border border-osap-border bg-osap-bg px-2 py-0.5 text-[11px] text-osap-ink"
                                  />
                                  <button
                                    type="button"
                                    onClick={() => {
                                      const num = parseInt(jumpMeasureInput, 10);
                                      const target = scoreSvg.measures.find((x) => x.number === num);
                                      if (target && audioRef.current) {
                                        audioRef.current.currentTime = target.start_s;
                                        setCurrentMeasureNum(target.number);
                                      }
                                    }}
                                    className="rounded border border-osap-border bg-osap-bg px-2 py-0.5 font-semibold text-osap-ink hover:border-purple-500"
                                  >
                                    {st("audio.jumpGo")}
                                  </button>
                                </div>
                              ) : null}
                            </div>
                          ) : null}
                          {currentMeasureNum ? (
                            <span className="rounded-full bg-purple-100 px-2.5 py-0.5 text-[11px] font-semibold text-purple-900">
                              {st("review.measure")} {currentMeasureNum}
                            </span>
                          ) : scoreSvg ? (
                            <span className="text-[11px] text-osap-muted">
                              {st("audio.clickHint")}
                            </span>
                          ) : null}
                        </div>
                        {showSyncScore ? (
                          scoreSvgLoading ? (
                            <p className="text-osap-muted">{st("audio.renderingScore")}</p>
                          ) : scoreSvg ? (
                            (scoreSvg.layout ?? scoreLayout) === "ribbon" ? (
                              <div className="relative rounded-lg border border-osap-border bg-white">
                                {/* Línea fija del cursor de reproducción (25 % desde la izquierda) */}
                                <div
                                  className="pointer-events-none absolute bottom-2 top-2 z-10 w-1 -translate-x-1/2 rounded-full bg-purple-600/85 shadow-[0_0_8px_rgba(147,51,234,0.8)]"
                                  style={{ left: "25%" }}
                                />
                                <div
                                  ref={scoreWrapRef}
                                  onClick={handleScoreClick}
                                  className="cursor-pointer overflow-x-auto overflow-y-hidden py-3"
                                >
                                  <div
                                    className="inline-block pl-[25%] pr-[75%] [&>svg]:h-[340px] [&>svg]:w-auto [&>svg]:max-w-none"
                                    dangerouslySetInnerHTML={{ __html: scoreSvg.pages[0] ?? "" }}
                                  />
                                </div>
                              </div>
                            ) : (
                              <div
                                ref={scoreWrapRef}
                                onClick={handleScoreClick}
                                className="relative max-h-[480px] cursor-pointer overflow-auto rounded-lg border border-osap-border bg-white p-3"
                              >
                                {cursorStyle.visible ? (
                                  <div
                                    style={{
                                      left: `${cursorStyle.left}px`,
                                      top: `${cursorStyle.top}px`,
                                      height: `${cursorStyle.height}px`,
                                    }}
                                    className="pointer-events-none absolute z-10 w-1 -translate-x-1/2 rounded-full bg-purple-600/80 shadow-[0_0_8px_rgba(147,51,234,0.75)]"
                                  />
                                ) : null}
                                <div className="space-y-4">
                                  {scoreSvg.pages.map((svgMarkup, pIdx) => (
                                    <div
                                      key={pIdx}
                                      className="[&>svg]:h-auto [&>svg]:w-full"
                                      dangerouslySetInnerHTML={{ __html: svgMarkup }}
                                    />
                                  ))}
                                </div>
                              </div>
                            )
                          ) : null
                        ) : null}
                      </div>
                    </div>
                  ) : null}
                </>
              ) : null}
            </>
          )}
        </section>
      </div>

      {/* C. Tira compacta de «Partituras recientes» (todas cargables en el taller) */}
      {jobs.length > 0 ? (
        <section className="rounded-xl border border-osap-border bg-osap-surface px-4 py-3 shadow-sm">
          <div className="mb-2 flex items-center justify-between">
            <h2 className="font-display text-xs font-semibold uppercase tracking-wide text-osap-muted">
              {st("recents.title", { n: jobs.length })}
            </h2>
            <span className="text-[11px] text-osap-muted">
              {st("recents.hint")}
            </span>
          </div>
          <div className="flex gap-2.5 overflow-x-auto pb-1">
            {jobs.map((j) => {
              const isSelected = activeJob?.job_id === j.job_id;
              return (
                <div
                  key={j.job_id}
                  className={`relative flex min-w-[230px] max-w-[280px] shrink-0 flex-col justify-between gap-2 rounded-lg border p-2.5 text-xs transition ${
                    isSelected
                      ? "border-osap-accent bg-osap-accent-soft/30"
                      : "border-osap-border bg-osap-bg/50 hover:border-osap-accent/60"
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => removeJobFromRecents(j.job_id)}
                    title={st("recents.removeTitle")}
                    aria-label={`${st("recents.removeTitle")}: ${j.filename}`}
                    className="absolute right-1.5 top-1.5 rounded px-1.5 py-0.5 text-xs font-bold text-osap-muted hover:bg-red-100 hover:text-red-700"
                  >
                    ×
                  </button>
                  <button
                    type="button"
                    onClick={() => selectJobInStudio(j, "files")}
                    className="pr-5 text-left"
                  >
                    <p className="truncate font-semibold text-osap-ink" title={j.filename}>
                      {j.filename}
                    </p>
                    <p className="mt-0.5 text-[11px] text-osap-muted">
                      {j.source_kind === "musicxml_import" ? "MusicXML" : `PDF (${j.pages_spec || st("recents.allPages")})`} ·{" "}
                      {j.status === "ready" ? st("job.ready") : j.status}
                    </p>
                    {jobNotes[j.job_id] ? (
                      <p className="mt-1 line-clamp-2 rounded bg-osap-surface px-1.5 py-0.5 text-[11px] italic text-osap-ink/85">
                        “{jobNotes[j.job_id]}”
                      </p>
                    ) : null}
                  </button>
                  {j.status === "ready" ? (
                    <div className="flex flex-wrap gap-1.5">
                      <button
                        type="button"
                        onClick={() => selectJobInStudio(j, "files")}
                        className="rounded bg-osap-accent px-2 py-0.5 text-[11px] font-semibold text-white hover:opacity-95"
                      >
                        {st("recents.open")}
                      </button>
                      <button
                        type="button"
                        onClick={() => selectJobInStudio(j, "arrange")}
                        className="rounded border border-osap-border bg-osap-surface px-2 py-0.5 text-[11px] font-medium text-osap-ink hover:border-osap-accent"
                      >
                        {st("recents.arrange")}
                      </button>
                      <button
                        type="button"
                        onClick={() => selectJobInStudio(j, "audio")}
                        className="rounded border border-purple-300 bg-purple-50 px-2 py-0.5 text-[11px] font-medium text-purple-900 hover:bg-purple-100"
                      >
                        {st("recents.audio")}
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          downloadDirectOrBlob(
                            `/api/v1/omr/jobs/${encodeURIComponent(j.job_id)}/musicxml?download=1`,
                            "application/xml; charset=utf-8",
                            `${stripScoreExt(j.filename)}.musicxml`,
                            j.view_token,
                          )
                        }
                        className="rounded border border-osap-border bg-osap-surface px-2 py-0.5 text-[11px] font-medium text-osap-muted hover:text-osap-ink"
                      >
                        MXL
                      </button>
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        </section>
      ) : null}
    </div>
  );
}

export default ConvertPdfPage;
