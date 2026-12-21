// Página "Convertir PDF a MusicXML" (/convertir-pdf):
// permite subir un PDF propio o convertir un PDF del catálogo OSAP mediante el servicio osap-omr,
// con estimación previa de duración, seguimiento en vivo, Comparador Visual y descarga del MusicXML.

import { useCallback, useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { PageHero } from "../components/PageHero";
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
    parts_count?: number;
    measures_per_part?: number;
    rhythm_accuracy_pct?: number;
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
}

const CATEGORY_LABELS: Record<string, string> = {
  coro: "Coro",
  camara: "Música de cámara",
  orquesta: "Orquesta",
  teclado: "Teclado",
};

const MODE_LABELS: Record<string, string> = {
  direct_4voice: "Extracción fiel de 4 voces",
  extracted: "Armonía extraída del acompañamiento",
  harmonized: "Armonización diatónica automática",
};

function authHeaders(token: string | null): Record<string, string> {
  return token ? { Authorization: `Bearer ${token}` } : {};
}

export function ConvertPdfPage() {
  const [params] = useSearchParams();
  const catalogPdfUrl = params.get("pdf") ?? "";
  const catalogWorkId = params.get("work_id") ?? "";
  const catalogTitle = params.get("title") ?? "";

  const user = useAuth((s) => s.user);
  const token = useAuth((s) => s.accessToken);

  const [status, setStatus] = useState<OmrStatus | null>(null);
  const [jobs, setJobs] = useState<OmrJob[]>([]);
  const [activeJob, setActiveJob] = useState<OmrJob | null>(null);

  const [file, setFile] = useState<File | null>(null);
  const [estimate, setEstimate] = useState<EstimateInfo | null>(null);
  const [pagesSpec, setPagesSpec] = useState("1-3");
  const [extractLyrics, setExtractLyrics] = useState(true);
  const [visualVerify, setVisualVerify] = useState(true);
  const [publishPdfAllowed, setPublishPdfAllowed] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Estado del adaptador multi-formación
  const [presets, setPresets] = useState<ArrangePreset[]>([]);
  const [arrangePreset, setArrangePreset] = useState<string>("satb");
  const [arrangeTranspose, setArrangeTranspose] = useState<number>(0);
  const [arrangeJobId, setArrangeJobId] = useState<string>("");
  const [arrangeFile, setArrangeFile] = useState<File | null>(null);
  const [arranging, setArranging] = useState(false);
  const [arrangeError, setArrangeError] = useState<string | null>(null);
  const [arrangeResult, setArrangeResult] = useState<ArrangeResultInfo | null>(null);

  // Flujo voluntario "Aportar a OpenMusicRepository" tras finalizar conversión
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
      if (jobsRes && jobsRes.ok) {
        const jJson = await jobsRes.json();
        if (Array.isArray(jJson?.data?.items)) {
          setJobs(jJson.data.items as OmrJob[]);
        }
      }
      if (presetsRes.ok) {
        const pJson = await presetsRes.json();
        if (Array.isArray(pJson?.data?.presets)) {
          setPresets(pJson.data.presets as ArrangePreset[]);
        }
      }
    } catch {
      // Silencioso en carga inicial
    }
  }, [token]);

  useEffect(() => {
    void loadStatusAndJobs();
  }, [loadStatusAndJobs]);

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
        // Reintentará en el siguiente ciclo
      }
    }, 4000);
    return () => clearInterval(timer);
  }, [activeJob, token, loadStatusAndJobs]);

  const onFileChange = async (selected: File | null) => {
    setFile(selected);
    setEstimate(null);
    setError(null);
    if (!selected) return;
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
        setPagesSpec(est.pages <= 3 ? "all" : "1-3");
      }
    } catch {
      setError("No se pudo conectar con el servidor para analizar el PDF.");
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!file && !catalogPdfUrl) {
      setError("Selecciona un fichero PDF desde tu equipo.");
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
      setActiveJob(created);
      setJobs((prev) => [created, ...prev.filter((j) => j.job_id !== created.job_id)]);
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

  const handleArrange = async (e: React.FormEvent) => {
    e.preventDefault();
    setArrangeError(null);
    setArrangeResult(null);
    if (!arrangeFile && !arrangeJobId) {
      setArrangeError("Sube un fichero .musicxml/.mxl o elige una conversión OMR completada.");
      return;
    }
    setArranging(true);
    try {
      const fd = new FormData();
      fd.append("preset", arrangePreset);
      fd.append("transpose_semitones", String(arrangeTranspose));
      if (arrangeFile) {
        fd.append("file", arrangeFile);
      } else {
        fd.append("job_id", arrangeJobId);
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
        ? arrangeFile.name.replace(/\.(musicxml|xml|mxl)$/i, "")
        : (jobs.find((j) => j.job_id === arrangeJobId)?.filename.replace(/\.pdf$/i, "") ?? "partitura");
      const transSuffix = arrangeTranspose !== 0 ? `_${arrangeTranspose > 0 ? `+${arrangeTranspose}` : arrangeTranspose}st` : "";
      const outName = `${baseName}_${arrangePreset}${transSuffix}.musicxml`;
      const blob = new Blob([await res.arrayBuffer()], { type: "application/vnd.recordare.musicxml+xml" });
      const blobUrl = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = blobUrl;
      a.download = outName;
      a.click();

      const selectedPreset = presets.find((p) => p.id === arrangePreset);
      setArrangeResult({
        filename: outName,
        presetLabel: selectedPreset?.label ?? arrangePreset,
        mode: res.headers.get("X-Arrange-Mode") ?? "extracted",
        key: res.headers.get("X-Arrange-Key") ?? "—",
        parts: res.headers.get("X-Arrange-Parts") ?? "—",
        measures: res.headers.get("X-Arrange-Measures") ?? "—",
      });
    } catch {
      setArrangeError("Error de conexión al adaptar la partitura.");
    } finally {
      setArranging(false);
    }
  };

  const openInMuseEncore = (
    jobId: string,
    filename?: string,
    viewToken?: string,
    unrolled = false,
  ) => {
    const stem = (filename || "partitura")
      .replace(/\.pdf$/i, "")
      .replace(/[^a-zA-Z0-9._-]+/g, "_")
      .replace(/^_+|_+$/g, "") || "partitura";
    const qs = viewToken ? `?vt=${encodeURIComponent(viewToken)}` : "";
    const pathSegment = unrolled
      ? `/api/v1/omr/jobs/${encodeURIComponent(jobId)}/unrolled/${encodeURIComponent(stem)}_entera.musicxml${qs}`
      : `/api/v1/omr/jobs/${encodeURIComponent(jobId)}/file/${encodeURIComponent(stem)}.musicxml${qs}`;
    const source = new URL(pathSegment, window.location.origin).toString();
    // Abrir MuseEncore en el mismo dominio (app.openmusicrepository.com/muse/) sin redirigir a Chorus
    const viewerBase =
      import.meta.env.VITE_MUSEENCORE_VIEWER_URL || `${window.location.origin}/muse/`;
    window.open(`${viewerBase}?url=${encodeURIComponent(source)}`, "_blank", "noopener");
  };

  const [deepStudyBusy, setDeepStudyBusy] = useState(false);
  const [savePrivateBusy, setSavePrivateBusy] = useState(false);
  const [uploadEditedBusy, setUploadEditedBusy] = useState(false);
  const [jobActionNotice, setJobActionNotice] = useState<string | null>(null);
  const [audioParts, setAudioParts] = useState<Array<{ part_index: number; part_name: string; is_vocal: boolean; has_lyrics: boolean }> | null>(null);
  const [audioDiffsingerOk, setAudioDiffsingerOk] = useState<boolean>(false);
  const [audioEngine, setAudioEngine] = useState<"auto" | "diffsinger" | "formant">("auto");
  const [audioPanelOpen, setAudioPanelOpen] = useState(false);
  const [audioMode, setAudioMode] = useState<"tutti" | "focus" | "solo">("solo");
  const [audioPartIdx, setAudioPartIdx] = useState<number>(1);
  const [audioUnrolled, setAudioUnrolled] = useState(false);
  const [audioSrc, setAudioSrc] = useState<string | null>(null);
  const [audioLoading, setAudioLoading] = useState(false);
  const [audioElapsed, setAudioElapsed] = useState(0);
  const [audioError, setAudioError] = useState<string | null>(null);
  const [audioAbort, setAudioAbort] = useState<AbortController | null>(null);

  const openAudioPanel = async (job: OmrJob) => {
    setAudioPanelOpen((prev) => !prev);
    if (audioParts !== null) return;
    try {
      const vtQs = job.view_token ? `?vt=${encodeURIComponent(job.view_token)}` : "";
      const res = await fetch(`/api/v1/omr/jobs/${encodeURIComponent(job.job_id)}/audio/parts${vtQs}`, {
        headers: authHeaders(token),
      });
      const json = await res.json().catch(() => null);
      if (res.ok && json?.data?.parts) {
        setAudioParts(json.data.parts);
        setAudioDiffsingerOk(Boolean(json.data.diffsinger_available));
      }
    } catch {
      /* ignore */
    }
  };

  const buildAudioUrl = (job: OmrJob, download = false) => {
    const params = new URLSearchParams();
    params.set("mode", audioMode);
    if (audioMode !== "tutti") params.set("part_index", String(audioPartIdx));
    params.set("unrolled", audioUnrolled ? "true" : "false");
    params.set("format", "mp3");
    params.set("engine", audioEngine);
    if (download) params.set("download", "1");
    if (job.view_token) params.set("vt", job.view_token);
    return `/api/v1/omr/jobs/${encodeURIComponent(job.job_id)}/audio?${params.toString()}`;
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

  const handleUploadEditedMusicXml = async (jobId: string, editedFile: File) => {
    setError(null);
    setJobActionNotice(null);
    setUploadEditedBusy(true);
    try {
      const fd = new FormData();
      fd.append("file", editedFile);
      const res = await fetch(`/api/v1/omr/jobs/${encodeURIComponent(jobId)}/musicxml`, {
        method: "PUT",
        headers: authHeaders(token),
        body: fd,
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        setError(json?.error?.message ?? `Error ${res.status} al guardar la edición.`);
        return;
      }
      const updated = json.data as OmrJob;
      setActiveJob(updated);
      setJobs((prev) => prev.map((j) => (j.job_id === jobId ? updated : j)));
      setJobActionNotice("Versión modificada guardada. Las descargas (MusicXML y PDF) usarán tu edición.");
    } catch {
      setError("No se pudo guardar el MusicXML modificado.");
    } finally {
      setUploadEditedBusy(false);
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

  const downloadDirectOrBlob = (url: string, contentType: string, downloadName: string, viewToken?: string) => {
    // Usar enlace directo firmado con ?vt=... evita avisos extra de blob URLs en navegadores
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

  const selectJobForArrange = (jobId: string) => {
    setArrangeFile(null);
    setArrangeJobId(jobId);
    setArrangeError(null);
    setArrangeResult(null);
    document.getElementById("omr-arranger-section")?.scrollIntoView({ behavior: "smooth" });
  };

  const openContributePanel = (job: OmrJob) => {
    setContribOpen((prev) => !prev);
    setContribError(null);
    setContribSuccessId(null);
    if (job.work_id) {
      setContribMode("existing");
      setContribWorkId(job.work_id);
    } else if (!contribTitle) {
      setContribTitle(job.filename.replace(/\.pdf$/i, "").replace(/[_-]+/g, " ").trim());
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
  const readyJobs = jobs.filter((j) => j.status === "ready");
  const currentPreset = presets.find((p) => p.id === arrangePreset) ?? null;

  return (
    <div className="space-y-6">
      <PageHero
        eyebrow="OSAP OMR"
        title="Convertir partitura PDF a MusicXML"
        subtitle="Sube un PDF musical o parte de una obra del catálogo para obtener un MusicXML editable, revisar las diferencias compás a compás y guardarlo o proponer su publicación."
      >
        <div className="mt-3 flex flex-wrap items-center gap-3 text-xs">
          <a
            href="/manual-omr.html"
            target="_blank"
            rel="noopener noreferrer"
            className="rounded-lg border border-osap-accent px-3 py-1.5 font-semibold text-osap-accent hover:bg-osap-accent-soft"
          >
            Leer manual de usuario (HTML) ↗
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
                ? `Motor OMR activo (en cola: ${status.queue_pending})`
                : typeof window !== "undefined" &&
                    ["localhost", "127.0.0.1", "osap-app"].includes(window.location.hostname)
                  ? "Motor OMR en espera (arranca `osap-omr serve` o `restart-dev.ps1`)"
                  : "Servicio de conversión temporalmente en mantenimiento"}
            </span>
          ) : null}
          {quota ? (
            <span className="rounded-full border border-osap-border bg-osap-surface px-2.5 py-1 text-osap-ink">
              {quota.is_admin
                ? "Cuota: Admin (sin limitaciones)"
                : quota.promo_free_until
                  ? `Acceso libre de lanzamiento hasta el ${quota.promo_free_until.split("-").reverse().join("/")}`
                  : !user
                    ? `Visitante: ${quota.used_today}/${quota.daily_limit} conversión/descarga hoy (inicia sesión para 3/día y guardar)`
                    : `Cuota hoy: ${quota.used_today}/${quota.daily_limit} · Créditos extra: ${quota.bonus_credits}`}
            </span>
          ) : null}
        </div>
      </PageHero>

      <form
        onSubmit={handleSubmit}
        className="space-y-4 rounded-xl border border-osap-border bg-osap-surface p-5 shadow-sm"
      >
        {catalogPdfUrl && !file ? (
          <div className="rounded-lg border border-osap-accent/30 bg-osap-accent-soft/40 p-3 text-sm">
            <strong>PDF seleccionado desde el catálogo:</strong> {catalogTitle || catalogPdfUrl}
          </div>
        ) : null}

        <div>
          <span className="block text-sm font-medium text-osap-ink">
            Subir fichero PDF musical (máx. 40 MB)
          </span>
          <div className="mt-2 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-dashed border-osap-border bg-osap-bg px-4 py-3">
            <div className="flex min-w-0 flex-wrap items-center gap-3">
              <label
                htmlFor="omr-pdf-input"
                className="cursor-pointer rounded-lg border border-osap-accent bg-osap-surface px-3.5 py-2 text-xs font-semibold text-osap-accent shadow-sm hover:bg-osap-accent-soft"
              >
                {file ? "Cambiar archivo PDF…" : "Elegir archivo PDF…"}
              </label>
              <input
                id="omr-pdf-input"
                type="file"
                accept="application/pdf,.pdf"
                onChange={(e) => void onFileChange(e.target.files?.[0] ?? null)}
                className="sr-only"
              />
              {file ? (
                <div className="min-w-0 text-sm">
                  <p className="truncate font-medium text-osap-ink">{file.name}</p>
                  <p className="text-xs text-osap-muted">
                    {(file.size / (1024 * 1024)).toFixed(2)} MB
                  </p>
                </div>
              ) : (
                <span className="text-xs text-osap-muted">
                  Ningún archivo seleccionado todavía
                </span>
              )}
            </div>
            {file ? (
              <button
                type="button"
                onClick={() => {
                  setFile(null);
                  setEstimate(null);
                  setError(null);
                }}
                className="rounded-lg border border-osap-border px-2.5 py-1 text-xs text-osap-muted hover:text-osap-ink"
              >
                Quitar
              </button>
            ) : null}
          </div>
        </div>

        {estimate ? (
          <div
            className={`rounded-lg border p-3 text-sm ${
              estimate.warn_long
                ? "border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200"
                : "border-osap-border bg-osap-bg text-osap-ink"
            }`}
          >
            <p className="font-medium">
              {estimate.filename}: <strong>{estimate.pages} páginas</strong> · duración estimada completa:{" "}
              <strong>
                {estimate.estimated_minutes_min}–{estimate.estimated_minutes_max} min
              </strong>
              .
            </p>
            {estimate.warn_long ? (
              <p className="mt-1 text-xs">
                Esta partitura es larga: para que no parezca colgado, te recomendamos probar primero con{" "}
                <code>1-3</code> páginas o dejar la obra completa en segundo plano (puedes cerrar esta pantalla y
                volver luego a «Mis conversiones»).
              </p>
            ) : null}
          </div>
        ) : null}

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="block text-xs font-medium text-osap-muted" htmlFor="omr-pages">
              Rango de páginas (ej. <code>1-3</code>, <code>3-18</code> o <code>all</code>)
            </label>
            <input
              id="omr-pages"
              type="text"
              value={pagesSpec}
              onChange={(e) => setPagesSpec(e.target.value)}
              placeholder="all"
              className="mt-1 w-full rounded-lg border border-osap-border bg-osap-bg px-3 py-1.5 text-sm text-osap-ink"
            />
          </div>
          <div className="flex flex-col justify-center gap-2 text-xs text-osap-ink">
            <label className="inline-flex items-center gap-2">
              <input
                type="checkbox"
                checked={extractLyrics}
                onChange={(e) => setExtractLyrics(e.target.checked)}
              />
              Extraer letra coral (OCR) compás a compás
            </label>
            <label className="inline-flex items-center gap-2">
              <input
                type="checkbox"
                checked={visualVerify}
                onChange={(e) => setVisualVerify(e.target.checked)}
              />
              Generar Comparador Visual (original vs. generado)
            </label>
            {file && user ? (
              <label className="inline-flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={publishPdfAllowed}
                  onChange={(e) => setPublishPdfAllowed(e.target.checked)}
                />
                Autorizo publicar PDF + MusicXML en OSAP (dominio público / obra propia) para ganar +1 crédito al aprobarse
              </label>
            ) : null}
          </div>
        </div>

        {error ? (
          <p className="rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-700 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300">
            {error}
          </p>
        ) : null}

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="submit"
            disabled={submitting || isConverting || (!file && !catalogPdfUrl)}
            className="rounded-lg bg-osap-accent px-4 py-2 text-sm font-semibold text-white hover:opacity-95 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {submitting
              ? "Enviando a la cola OMR…"
              : isConverting
                ? "Conversión en curso…"
                : "Iniciar conversión PDF → MusicXML"}
          </button>
          {isConverting && activeJob ? (
            <button
              type="button"
              disabled={cancelling}
              onClick={() => void handleCancelJob(activeJob.job_id)}
              className="rounded-lg border border-red-300 bg-red-50 px-3.5 py-2 text-sm font-semibold text-red-700 hover:bg-red-100 disabled:opacity-50 dark:border-red-800 dark:bg-red-950/40 dark:text-red-300"
            >
              {cancelling ? "Cancelando…" : "Cancelar conversión"}
            </button>
          ) : null}
          <span className="text-xs text-osap-muted">
            Al terminar podrás revisar las diferencias, abrir el MusicXML y guardarlo o proponer su publicación.
          </span>
        </div>
      </form>

      {activeJob ? (
        <section className="space-y-3 rounded-xl border border-osap-border bg-osap-surface p-5 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-display text-lg font-semibold text-osap-ink">
              Conversión actual: {activeJob.filename}
            </h2>
            <span className="rounded-full bg-osap-accent-soft px-2.5 py-0.5 text-xs font-semibold text-osap-accent">
              {activeJob.status === "queued"
                ? "En cola…"
                : activeJob.status === "running"
                  ? `Procesando página ${activeJob.pages_done}/${activeJob.pages_total || "?"}`
                : activeJob.status === "ready"
                  ? "Completada"
                  : activeJob.status === "cancelled"
                    ? "Cancelada"
                    : "Error"}
            </span>
          </div>

          {activeJob.status === "running" || activeJob.status === "queued" ? (
            <div className="space-y-2">
              <div className="h-2.5 w-full overflow-hidden rounded-full bg-osap-bg">
                <div
                  className="h-full bg-osap-accent transition-all"
                  style={{
                    width:
                      activeJob.pages_total > 0
                        ? `${Math.max(8, Math.round((activeJob.pages_done / activeJob.pages_total) * 100))}%`
                        : "12%",
                  }}
                />
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs text-osap-muted">
                  No se ha colgado: puedes dejar esta pestaña abierta o volver más tarde desde «Mis conversiones».
                </p>
                <button
                  type="button"
                  disabled={cancelling}
                  onClick={() => void handleCancelJob(activeJob.job_id)}
                  className="rounded-lg border border-red-300 px-2.5 py-1 text-xs font-medium text-red-700 hover:bg-red-50 disabled:opacity-50 dark:border-red-800 dark:text-red-300"
                >
                  {cancelling ? "Cancelando…" : "Cancelar conversión"}
                </button>
              </div>
            </div>
          ) : null}

          {activeJob.status === "failed" || activeJob.status === "cancelled" ? (
            <p className="text-sm text-red-600">{activeJob.error || "Conversión detenida."}</p>
          ) : null}

          {activeJob.status === "ready" ? (
            <div className="space-y-3">
              {activeJob.summary ? (
                <p className="text-xs text-osap-muted">
                  Partes: <strong>{activeJob.summary.parts_count ?? "—"}</strong> · Compases:{" "}
                  <strong>{activeJob.summary.measures_per_part ?? "—"}</strong> · Exactitud rítmica:{" "}
                  <strong>{activeJob.summary.rhythm_accuracy_pct ?? "—"}%</strong> · Sílabas:{" "}
                  <strong>{activeJob.summary.lyrics_attached ?? 0}</strong>
                  {activeJob.summary.visual_verification ? (
                    <>
                      {" "}
                      · Sospechosos en comparador:{" "}
                      <strong>
                        {activeJob.summary.visual_verification.suspicious_measures}/
                        {activeJob.summary.visual_verification.checked_measures}
                      </strong>
                    </>
                  ) : null}
                </p>
              ) : null}
              {activeJob.summary?.deep_study?.recommended && !activeJob.summary?.deep_study?.applied ? (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-950">
                  <div>
                    <strong>Estudio profundo recomendado:</strong> {activeJob.summary.deep_study.reason}{" "}
                    Podemos reanalizar solo los {activeJob.summary.deep_study.problematic_staves} pentagramas
                    problemáticos con teoría musical avanzada (tiempo aproximado:{" "}
                    <strong>~{activeJob.summary.deep_study.estimated_seconds} s</strong>, sin consumir cuota).
                  </div>
                  <button
                    type="button"
                    disabled={deepStudyBusy}
                    onClick={() => void handleLaunchDeepStudy(activeJob.job_id)}
                    className="rounded-lg bg-amber-700 px-3 py-1.5 font-semibold text-white hover:bg-amber-800 disabled:opacity-60"
                  >
                    {deepStudyBusy
                      ? "Iniciando…"
                      : `Lanzar estudio profundo (~${activeJob.summary.deep_study.estimated_seconds} s)`}
                  </button>
                </div>
              ) : null}
              {activeJob.summary?.deep_study?.applied ? (
                <p className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs text-emerald-900">
                  ✓ {activeJob.summary.deep_study.reason}
                </p>
              ) : null}
              {jobActionNotice ? (
                <p className="rounded-lg border border-sky-200 bg-sky-50 px-3 py-1.5 text-xs text-sky-900">
                  {jobActionNotice}
                </p>
              ) : null}
              <div className="space-y-2.5 pt-1">
                {/* Fila 1: Partitura original */}
                <div className="flex flex-wrap items-center gap-2">
                  <span className="w-44 shrink-0 text-[11px] font-semibold uppercase tracking-wide text-osap-muted">
                    Partitura original
                  </span>
                  <button
                    type="button"
                    onClick={() => openInMuseEncore(activeJob.job_id, activeJob.filename, activeJob.view_token, false)}
                    className="rounded-lg bg-osap-accent px-3 py-1.5 text-xs font-semibold text-white hover:opacity-95"
                  >
                    Abrir en editor (MuseEncore) ↗
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      downloadDirectOrBlob(
                        `/api/v1/omr/jobs/${encodeURIComponent(activeJob.job_id)}/musicxml?download=1`,
                        "application/xml; charset=utf-8",
                        `${activeJob.filename.replace(/\.pdf$/i, "")}${activeJob.summary?.edited ? "_editado" : ""}.musicxml`,
                        activeJob.view_token,
                      )
                    }
                    className="rounded-lg border border-osap-border bg-osap-bg px-3 py-1.5 text-xs font-semibold text-osap-ink hover:border-osap-accent"
                  >
                    {activeJob.summary?.edited ? "Descargar .musicxml (editado)" : "Descargar .musicxml"}
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      downloadDirectOrBlob(
                        `/api/v1/omr/jobs/${encodeURIComponent(activeJob.job_id)}/rendered-pdf?download=1`,
                        "application/pdf",
                        `${activeJob.filename.replace(/\.pdf$/i, "")}${activeJob.summary?.edited ? "_editado" : ""}.pdf`,
                        activeJob.view_token,
                      )
                    }
                    className="rounded-lg border border-osap-border bg-osap-bg px-3 py-1.5 text-xs font-semibold text-osap-ink hover:border-osap-accent"
                  >
                    {activeJob.summary?.edited ? "Descargar .pdf (editado)" : "Descargar .pdf"}
                  </button>
                </div>

                {/* Fila 2: Partitura entera (repeticiones desplegadas, sin saltos) */}
                <div className="flex flex-wrap items-center gap-2 border-t border-osap-border/60 pt-2">
                  <span className="w-44 shrink-0 text-[11px] font-semibold uppercase tracking-wide text-indigo-800">
                    Entera (sin saltos)
                  </span>
                  <button
                    type="button"
                    onClick={() => openInMuseEncore(activeJob.job_id, activeJob.filename, activeJob.view_token, true)}
                    title="Despliega repeticiones, casillas 1ª/2ª y D.C./D.S. en una partitura lineal de principio a fin"
                    className="rounded-lg border border-indigo-600 bg-indigo-50 px-3 py-1.5 text-xs font-semibold text-indigo-900 hover:bg-indigo-100"
                  >
                    Abrir en editor (MuseEncore) ↗
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      downloadDirectOrBlob(
                        `/api/v1/omr/jobs/${encodeURIComponent(activeJob.job_id)}/unrolled-musicxml?download=1`,
                        "application/xml; charset=utf-8",
                        `${activeJob.filename.replace(/\.pdf$/i, "")}_entera.musicxml`,
                        activeJob.view_token,
                      )
                    }
                    className="rounded-lg border border-indigo-300 bg-osap-bg px-3 py-1.5 text-xs font-semibold text-indigo-900 hover:border-indigo-600"
                  >
                    Descargar .musicxml
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      downloadDirectOrBlob(
                        `/api/v1/omr/jobs/${encodeURIComponent(activeJob.job_id)}/unrolled-pdf?download=1`,
                        "application/pdf",
                        `${activeJob.filename.replace(/\.pdf$/i, "")}_entera.pdf`,
                        activeJob.view_token,
                      )
                    }
                    className="rounded-lg border border-indigo-300 bg-osap-bg px-3 py-1.5 text-xs font-semibold text-indigo-900 hover:border-indigo-600"
                  >
                    Descargar .pdf
                  </button>
                </div>

                {/* Fila 3: Revisar, corregir y adaptar */}
                <div className="flex flex-wrap items-center gap-2 border-t border-osap-border/60 pt-2">
                  <span className="w-44 shrink-0 text-[11px] font-semibold uppercase tracking-wide text-osap-muted">
                    Revisar y adaptar
                  </span>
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
                    Comparador visual y corrector ↗
                  </button>
                  <label
                    title="Si has corregido la partitura en MuseEncore y la has descargado a tu equipo, súbela aquí para reemplazar la versión actual (se usará al descargar PDF, desplegar repeticiones o sintetizar voces)."
                    className="cursor-pointer rounded-lg border border-osap-border bg-osap-bg px-3 py-1.5 text-xs font-semibold text-osap-ink hover:border-osap-accent"
                  >
                    {uploadEditedBusy ? "Guardando edición…" : "Cargar .musicxml editado"}
                    <input
                      type="file"
                      accept=".musicxml,.xml"
                      className="hidden"
                      disabled={uploadEditedBusy}
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) void handleUploadEditedMusicXml(activeJob.job_id, f);
                        e.target.value = "";
                      }}
                    />
                  </label>
                  <button
                    type="button"
                    onClick={() => selectJobForArrange(activeJob.job_id)}
                    className="rounded-lg border border-osap-border bg-osap-bg px-3 py-1.5 text-xs font-semibold text-osap-ink hover:border-osap-accent"
                  >
                    Adaptar a SATB / cámara / orquesta…
                  </button>
                  <button
                    type="button"
                    onClick={() => void openAudioPanel(activeJob)}
                    className="rounded-lg border border-purple-600 bg-purple-50 px-3 py-1.5 text-xs font-semibold text-purple-900 hover:bg-purple-100"
                  >
                    ♫ Escuchar voces / pistas de ensayo
                  </button>
                </div>

                {audioPanelOpen ? (
                  <div className="space-y-2 rounded-lg border border-purple-200 bg-purple-50/50 p-3 text-xs">
                    <div className="flex flex-wrap items-center gap-2">
                      <strong className="text-purple-950">Síntesis vocal con letra (ensayo coral):</strong>
                      <select
                        value={audioMode}
                        onChange={(e) => setAudioMode(e.target.value as "tutti" | "focus" | "solo")}
                        className="rounded border border-purple-300 bg-white px-2 py-1 text-xs"
                      >
                        <option value="tutti">Tutti (todas las voces)</option>
                        <option value="focus">Voz destacada + coro de fondo</option>
                        <option value="solo">Solo una voz</option>
                      </select>
                      {audioMode !== "tutti" ? (
                        <select
                          value={audioPartIdx}
                          onChange={(e) => setAudioPartIdx(Number(e.target.value))}
                          className="rounded border border-purple-300 bg-white px-2 py-1 text-xs"
                        >
                          {(audioParts ?? [{ part_index: 1, part_name: "Parte 1" }]).map((p) => (
                            <option key={p.part_index} value={p.part_index}>
                              {p.part_name}
                            </option>
                          ))}
                        </select>
                      ) : null}
                      {audioDiffsingerOk ? (
                        <select
                          value={audioEngine}
                          onChange={(e) => setAudioEngine(e.target.value as "auto" | "diffsinger" | "formant")}
                          className="rounded border border-purple-300 bg-white px-2 py-1 text-xs"
                          title="Motor de síntesis vocal"
                        >
                          <option value="auto">Voz neuronal con letra (CHiAKi)</option>
                          <option value="formant">Formantes rápido (CPU)</option>
                        </select>
                      ) : null}
                      <label className="flex items-center gap-1 text-purple-950">
                        <input
                          type="checkbox"
                          checked={audioUnrolled}
                          onChange={(e) => setAudioUnrolled(e.target.checked)}
                        />
                        Entera (sin saltos)
                      </label>
                      <button
                        type="button"
                        disabled={audioLoading}
                        onClick={() => void handlePlayAudio(activeJob)}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-purple-700 px-3 py-1 font-semibold text-white hover:bg-purple-800 disabled:cursor-wait disabled:opacity-70"
                      >
                        {audioLoading ? (
                          <>
                            <span className="inline-block h-3 w-3 animate-spin rounded-full border-2 border-white/40 border-t-white" />
                            Generando… ({audioElapsed}s)
                          </>
                        ) : (
                          "▶ Generar y escuchar"
                        )}
                      </button>
                      {audioLoading && audioAbort ? (
                        <button
                          type="button"
                          onClick={() => audioAbort.abort()}
                          className="rounded-lg border border-red-300 bg-white px-2.5 py-1 font-semibold text-red-700 hover:bg-red-50"
                        >
                          Cancelar
                        </button>
                      ) : null}
                      <button
                        type="button"
                        disabled={audioLoading}
                        onClick={() =>
                          downloadDirectOrBlob(
                            buildAudioUrl(activeJob, true),
                            "audio/mpeg",
                            `${activeJob.filename.replace(/\.pdf$/i, "")}_${audioMode}.mp3`,
                          )
                        }
                        className="rounded-lg border border-purple-400 bg-white px-3 py-1 font-semibold text-purple-900 hover:bg-purple-100 disabled:opacity-50"
                      >
                        Descargar MP3
                      </button>
                    </div>
                    {audioDiffsingerOk && audioEngine !== "formant" ? (
                      <p className="text-[11px] text-purple-900/80">
                        Vocal: CHiAKi (DiffSinger) · La primera generación de cada voz tarda ~1–2 min en CPU y luego queda en caché instantánea.
                      </p>
                    ) : null}
                    {audioLoading ? (
                      <div className="flex items-center gap-2 rounded-md border border-purple-300 bg-white px-3 py-2 text-purple-900">
                        <span className="inline-block h-3.5 w-3.5 shrink-0 animate-spin rounded-full border-2 border-purple-300 border-t-purple-700" />
                        <span>
                          {audioDiffsingerOk && audioEngine !== "formant"
                            ? `Sintetizando voz neuronal con letra (CHiAKi)… ${audioElapsed}s transcurridos (puede tardar 1–2 min la primera vez).`
                            : `Sintetizando voces… ${audioElapsed}s transcurridos.`}
                        </span>
                      </div>
                    ) : null}
                    {audioError ? (
                      <p className="rounded-md border border-red-300 bg-red-50 px-3 py-1.5 text-red-700">
                        {audioError}
                      </p>
                    ) : null}
                    {audioSrc ? (
                      <audio
                        key={audioSrc}
                        controls
                        autoPlay
                        src={audioSrc}
                        className="w-full"
                      />
                    ) : null}
                  </div>
                ) : null}

                {/* Fila 4: Guardar / Compartir (solo usuarios logueados) */}
                {user ? (
                  <div className="flex flex-wrap items-center gap-2 border-t border-osap-border/60 pt-2">
                    <span className="w-44 shrink-0 text-[11px] font-semibold uppercase tracking-wide text-osap-muted">
                      Guardar / compartir
                    </span>
                    <button
                      type="button"
                      disabled={savePrivateBusy}
                      onClick={() => void handleSavePrivate(activeJob.job_id)}
                      className="rounded-lg border border-sky-600 bg-sky-50 px-3 py-1.5 text-xs font-semibold text-sky-900 hover:bg-sky-100 disabled:opacity-60"
                    >
                      {activeJob.summary?.saved_private
                        ? "✓ Guardado en mi área privada"
                        : savePrivateBusy
                          ? "Guardando…"
                          : "Guardar en mi área (privado)"}
                    </button>
                    <button
                      type="button"
                      onClick={() => openContributePanel(activeJob)}
                      className="rounded-lg border border-emerald-600 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100"
                    >
                      Aportar a OpenMusicRepository
                    </button>
                  </div>
                ) : null}
              </div>
              {user && contribOpen ? (
                <form
                  onSubmit={(e) => void handleSubmitContribution(e)}
                  className="mt-3 space-y-3 rounded-lg border border-emerald-200 bg-emerald-50/40 p-4 text-xs"
                >
                  <div className="flex items-center justify-between">
                    <h4 className="text-sm font-semibold text-osap-ink">
                      Aportar esta conversión a OpenMusicRepository
                    </h4>
                    <button
                      type="button"
                      onClick={() => setContribOpen(false)}
                      className="text-osap-muted hover:text-osap-ink"
                    >
                      Cerrar
                    </button>
                  </div>
                  <p className="text-osap-muted">
                    No necesitas ser compositor. El envío crea un expediente de revisión en{" "}
                    <Link to="/mis/aportaciones" className="underline">
                      Mis aportaciones
                    </Link>{" "}
                    y solo se incorpora al catálogo tras aprobación administrativa.
                  </p>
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
                    <label className="block">
                      <span className="font-medium text-osap-ink">ID de obra en OSAP</span>
                      <input
                        type="text"
                        value={contribWorkId}
                        onChange={(e) => setContribWorkId(e.target.value)}
                        placeholder="p. ej. 264"
                        className="mt-1 w-full rounded border border-osap-border bg-white px-2.5 py-1.5 text-xs"
                      />
                    </label>
                  ) : (
                    <div className="grid gap-2 sm:grid-cols-2">
                      <label className="block">
                        <span className="font-medium text-osap-ink">Título de la obra *</span>
                        <input
                          type="text"
                          value={contribTitle}
                          onChange={(e) => setContribTitle(e.target.value)}
                          placeholder="Título musical"
                          className="mt-1 w-full rounded border border-osap-border bg-white px-2.5 py-1.5 text-xs"
                        />
                      </label>
                      <label className="block">
                        <span className="font-medium text-osap-ink">Compositor (opcional)</span>
                        <input
                          type="text"
                          value={contribComposer}
                          onChange={(e) => setContribComposer(e.target.value)}
                          placeholder="Nombre del compositor si se conoce"
                          className="mt-1 w-full rounded border border-osap-border bg-white px-2.5 py-1.5 text-xs"
                        />
                      </label>
                    </div>
                  )}
                  <div className="grid gap-2 sm:grid-cols-2">
                    <label className="block">
                      <span className="font-medium text-osap-ink">Declaración de derechos y procedencia *</span>
                      <select
                        value={contribRights}
                        onChange={(e) => setContribRights(e.target.value)}
                        className="mt-1 w-full rounded border border-osap-border bg-white px-2.5 py-1.5 text-xs"
                      >
                        <option value="">— Selecciona una opción —</option>
                        <option value="public_domain">Obra de dominio público</option>
                        <option value="own_creation">Creación propia</option>
                        <option value="licensed">Material bajo licencia abierta identificada</option>
                        <option value="authorized_by_holder">Material con autorización del titular</option>
                        <option value="external_source">Material procedente de fuente externa</option>
                        <option value="unknown_pending">Derechos desconocidos o pendientes de comprobar</option>
                      </select>
                    </label>
                    <label className="block">
                      <span className="font-medium text-osap-ink">Tipo de recurso musical</span>
                      <select
                        value={contribResourceKind}
                        onChange={(e) => setContribResourceKind(e.target.value)}
                        className="mt-1 w-full rounded border border-osap-border bg-white px-2.5 py-1.5 text-xs"
                      >
                        <option value="transcription">Transcripción (PDF → MusicXML)</option>
                        <option value="edition">Edición moderna</option>
                        <option value="arrangement">Arreglo</option>
                        <option value="adaptation">Adaptación</option>
                        <option value="score">Partitura general</option>
                        <option value="parts">Particellas</option>
                      </select>
                    </label>
                  </div>
                  <div className="grid gap-2 sm:grid-cols-2">
                    <label className="block">
                      <span className="font-medium text-osap-ink">Licencia</span>
                      <select
                        value={contribLicense}
                        onChange={(e) => setContribLicense(e.target.value)}
                        className="mt-1 w-full rounded border border-osap-border bg-white px-2.5 py-1.5 text-xs"
                      >
                        <option value="PD">Dominio público (PD)</option>
                        <option value="CC0">CC0</option>
                        <option value="CC-BY">CC-BY</option>
                        <option value="CC-BY-SA">CC-BY-SA</option>
                      </select>
                    </label>
                    <label className="block">
                      <span className="font-medium text-osap-ink">Fuente / URL de procedencia (opcional)</span>
                      <input
                        type="text"
                        value={contribSource}
                        onChange={(e) => setContribSource(e.target.value)}
                        placeholder="URL o referencia de la edición origen"
                        className="mt-1 w-full rounded border border-osap-border bg-white px-2.5 py-1.5 text-xs"
                      />
                    </label>
                  </div>
                  <label className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={contribIncludePdf}
                      onChange={(e) => setContribIncludePdf(e.target.checked)}
                    />
                    <span>Adjuntar también el PDF original en la misma aportación (declaro tener autorización para distribuirlo)</span>
                  </label>
                  <label className="block">
                    <span className="font-medium text-osap-ink">
                      MusicXML corregido en MuseEncore (opcional; si lo dejas vacío se envía el generado por OMR)
                    </span>
                    <input
                      type="file"
                      accept=".musicxml,.xml,.mxl"
                      onChange={(e) => setContribEditedFile(e.target.files?.[0] ?? null)}
                      className="mt-1 block w-full text-xs"
                    />
                  </label>
                  {contribError ? (
                    <p className="rounded border border-red-200 bg-red-50 px-2.5 py-1.5 text-red-700">
                      {contribError}
                    </p>
                  ) : null}
                  {contribSuccessId ? (
                    <p className="rounded border border-emerald-300 bg-emerald-100 px-2.5 py-1.5 text-emerald-900">
                      Aportación <strong>#{contribSuccessId}</strong> enviada a revisión ({contribFilesCount} fichero{contribFilesCount === 1 ? "" : "s"} adjunto{contribFilesCount === 1 ? "" : "s"}). Puedes seguir su estado en{" "}
                      <Link to="/mis/aportaciones" className="font-semibold underline">
                        Mis aportaciones
                      </Link>
                      .
                    </p>
                  ) : null}
                  <button
                    type="submit"
                    disabled={contribBusy}
                    className="rounded-lg bg-emerald-700 px-4 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"
                  >
                    {contribBusy ? "Enviando aportación…" : "Enviar aportación a revisión"}
                  </button>
                </form>
              ) : null}
              {!user ? (
                <p className="text-xs text-osap-muted">
                  Sin sesión puedes abrir en <strong>MuseEncore</strong> y descargar el resultado; si quieres guardar
                  tu historial o proponer la publicación en OSAP,{" "}
                  <Link to="/cuenta" className="font-semibold text-osap-accent underline">
                    inicia sesión
                  </Link>
                  .
                </p>
              ) : null}
            </div>
          ) : null}
        </section>
      ) : null}

      {jobs.length > 0 ? (
        <section className="space-y-3 rounded-xl border border-osap-border bg-osap-surface p-5 shadow-sm">
          <h2 className="font-display text-base font-semibold text-osap-ink">Mis conversiones recientes</h2>
          <div className="divide-y divide-osap-border text-xs">
            {jobs.map((j) => (
              <div key={j.job_id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                <div>
                  <span className="font-medium text-osap-ink">{j.filename}</span>
                  <span className="ml-2 text-osap-muted">
                    ({j.pages_spec || "todas"}) · {j.status}
                  </span>
                </div>
                <div className="flex flex-wrap gap-2">
                  {j.status === "ready" ? (
                    <>
                      <button
                        type="button"
                        onClick={() => openInMuseEncore(j.job_id, j.filename, j.view_token)}
                        className="rounded bg-osap-accent px-2 py-1 font-medium text-white"
                      >
                        Editar en MuseEncore ↗
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          void openProtectedBlob(
                            `/api/v1/omr/jobs/${encodeURIComponent(j.job_id)}/visual-diff`,
                            "text/html; charset=utf-8",
                          )
                        }
                        className="rounded border border-osap-border px-2 py-1 text-osap-accent hover:bg-osap-accent-soft"
                      >
                        Comparador visual ↗
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          void openProtectedBlob(
                            `/api/v1/omr/jobs/${encodeURIComponent(j.job_id)}/musicxml?download=1`,
                            "application/vnd.recordare.musicxml+xml",
                            `${j.filename.replace(/\.pdf$/i, "")}.musicxml`,
                          )
                        }
                        className="rounded border border-osap-border px-2 py-1 font-medium text-osap-ink hover:border-osap-accent"
                      >
                        Descargar MXL
                      </button>
                      <button
                        type="button"
                        onClick={() => selectJobForArrange(j.job_id)}
                        className="rounded border border-osap-border px-2 py-1 text-osap-ink hover:border-osap-accent"
                      >
                        Adaptar…
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setActiveJob(j)}
                      className="rounded border border-osap-border px-2 py-1 text-osap-muted hover:text-osap-ink"
                    >
                      Ver progreso
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </section>
      ) : null}

      <section
        id="omr-arranger-section"
        className="space-y-4 rounded-xl border border-osap-border bg-osap-surface p-5 shadow-sm"
      >
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-osap-accent">
            Arreglista automático
          </p>
          <h2 className="font-display text-lg font-semibold text-osap-ink">
            Adaptar partitura a otra formación (SATB, cámara, orquesta o piano)
          </h2>
          <p className="mt-1 text-xs text-osap-muted">
            Parte de una conversión OMR completada o sube cualquier fichero <code>.musicxml</code> / <code>.mxl</code>.
            El motor extrae la armonía original (o armoniza automáticamente una melodía sola), respeta tesituras y claves
            de cada instrumento y permite transponer la tonalidad.
          </p>
        </div>

        <form onSubmit={handleArrange} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <span className="block text-xs font-medium text-osap-ink">
                Subir fichero MusicXML (.musicxml, .xml, .mxl)
              </span>
              <div className="mt-1 flex flex-wrap items-center gap-2 rounded-lg border border-dashed border-osap-border bg-osap-bg px-3 py-2">
                <label
                  htmlFor="omr-arrange-file"
                  className="cursor-pointer rounded border border-osap-accent bg-osap-surface px-2.5 py-1 text-xs font-semibold text-osap-accent hover:bg-osap-accent-soft"
                >
                  {arrangeFile ? "Cambiar MusicXML…" : "Elegir MusicXML…"}
                </label>
                <input
                  id="omr-arrange-file"
                  type="file"
                  accept=".musicxml,.xml,.mxl,application/vnd.recordare.musicxml+xml"
                  onChange={(e) => {
                    const f = e.target.files?.[0] ?? null;
                    setArrangeFile(f);
                    if (f) setArrangeJobId("");
                    setArrangeError(null);
                    setArrangeResult(null);
                  }}
                  className="sr-only"
                />
                <span className="truncate text-xs text-osap-muted">
                  {arrangeFile ? arrangeFile.name : "Ningún archivo seleccionado"}
                </span>
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-osap-ink" htmlFor="omr-arrange-job">
                O usar una conversión OMR completada
              </label>
              <select
                id="omr-arrange-job"
                value={arrangeJobId}
                onChange={(e) => {
                  setArrangeJobId(e.target.value);
                  if (e.target.value) setArrangeFile(null);
                  setArrangeError(null);
                  setArrangeResult(null);
                }}
                className="mt-1 block w-full rounded-lg border border-osap-border bg-osap-bg px-3 py-2 text-xs text-osap-ink"
              >
                <option value="">
                  {readyJobs.length > 0 ? "— Selecciona una conversión —" : "— Sin conversiones listas todavía —"}
                </option>
                {readyJobs.map((j) => (
                  <option key={j.job_id} value={j.job_id}>
                    {j.filename} ({j.pages_spec || "todas"})
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-3">
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-osap-ink" htmlFor="omr-arrange-preset">
                Formación destino
              </label>
              <select
                id="omr-arrange-preset"
                value={arrangePreset}
                onChange={(e) => setArrangePreset(e.target.value)}
                className="mt-1 block w-full rounded-lg border border-osap-border bg-osap-bg px-3 py-2 text-sm text-osap-ink"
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
                <p className="mt-1.5 text-xs text-osap-muted">
                  {currentPreset.description}
                  <br />
                  <span className="font-medium text-osap-ink">Partes:</span>{" "}
                  {currentPreset.parts_preview.join(" · ")}
                </p>
              ) : null}
            </div>

            <div>
              <label className="block text-xs font-medium text-osap-ink" htmlFor="omr-arrange-transpose">
                Transposición (semitonos)
              </label>
              <select
                id="omr-arrange-transpose"
                value={arrangeTranspose}
                onChange={(e) => setArrangeTranspose(Number(e.target.value))}
                className="mt-1 block w-full rounded-lg border border-osap-border bg-osap-bg px-3 py-2 text-sm text-osap-ink"
              >
                {[
                  { v: -5, l: "-5 (4ª justa abajo)" },
                  { v: -4, l: "-4 (3ª mayor abajo)" },
                  { v: -3, l: "-3 (3ª menor abajo)" },
                  { v: -2, l: "-2 (1 tono abajo)" },
                  { v: -1, l: "-1 (medio tono abajo)" },
                  { v: 0, l: "0 (tonalidad original)" },
                  { v: 1, l: "+1 (medio tono arriba)" },
                  { v: 2, l: "+2 (1 tono arriba)" },
                  { v: 3, l: "+3 (3ª menor arriba)" },
                  { v: 4, l: "+4 (3ª mayor arriba)" },
                  { v: 5, l: "+5 (4ª justa arriba)" },
                ].map((opt) => (
                  <option key={opt.v} value={opt.v}>
                    {opt.l}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {arrangeError ? (
            <p className="rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300">
              {arrangeError}
            </p>
          ) : null}

          {arrangeResult ? (
            <div className="rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-2 text-xs text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200">
              <strong>Adaptación descargada:</strong> <code>{arrangeResult.filename}</code> ·{" "}
              {arrangeResult.presetLabel} · {MODE_LABELS[arrangeResult.mode] ?? arrangeResult.mode} · Tonalidad:{" "}
              <strong>{arrangeResult.key}</strong> · {arrangeResult.parts} partes · {arrangeResult.measures} compases.
            </div>
          ) : null}

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="submit"
              disabled={arranging || (!arrangeFile && !arrangeJobId)}
              className="rounded-lg bg-osap-accent px-4 py-2 text-sm font-semibold text-white hover:opacity-95 disabled:opacity-50"
            >
              {arranging ? "Generando adaptación…" : "Generar y descargar adaptación (.musicxml)"}
            </button>
            <span className="text-xs text-osap-muted">
              Proceso instantáneo (2–5 segundos). No consume tu cuota diaria de conversión PDF.
            </span>
          </div>
        </form>
      </section>
    </div>
  );
}

export default ConvertPdfPage;
