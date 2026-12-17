// Página "Convertir PDF a MusicXML" (/convertir-pdf):
// permite subir un PDF propio o convertir un PDF del catálogo OSAP mediante el servicio osap-omr,
// con estimación previa de duración, seguimiento en vivo, Comparador Visual y descarga del MusicXML.

import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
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
  source_kind: string;
  pages_spec: string | null;
  status: "queued" | "running" | "ready" | "failed";
  pages_total: number;
  pages_done: number;
  estimated_seconds: number;
  summary: {
    parts_count?: number;
    measures_per_part?: number;
    rhythm_accuracy_pct?: number;
    lyrics_attached?: number;
    visual_verification?: {
      checked_measures?: number;
      suspicious_measures?: number;
      mean_optical_score?: number;
    };
  } | null;
  error: string | null;
  created_at: string;
}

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
  const [error, setError] = useState<string | null>(null);

  const loadStatusAndJobs = useCallback(async () => {
    try {
      const [stRes, jobsRes] = await Promise.all([
        fetch("/api/v1/omr/status", { headers: authHeaders(token) }),
        token ? fetch("/api/v1/omr/jobs", { headers: authHeaders(token) }) : Promise.resolve(null),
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
          if (updated.status === "ready" || updated.status === "failed") {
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
      const json = await res.json();
      if (!res.ok) {
        setError(json?.error?.message ?? "No se pudo leer el PDF.");
        return;
      }
      const est = json.data as EstimateInfo;
      setEstimate(est);
      setPagesSpec(est.pages <= 3 ? "all" : "1-3");
    } catch {
      setError("No se pudo analizar el PDF.");
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!user || !token) {
      setError("Inicia sesión en la parte superior para lanzar y guardar conversiones OMR.");
      return;
    }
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
      const json = await res.json();
      if (!res.ok) {
        setError(json?.error?.message ?? `Error ${res.status} al crear la conversión.`);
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

  const quota = status?.quota;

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
                : "Motor OMR en espera (arranca `osap-omr serve` en el servidor)"}
            </span>
          ) : null}
          {quota ? (
            <span className="rounded-full border border-osap-border bg-osap-surface px-2.5 py-1 text-osap-ink">
              {quota.unlimited
                ? "Cuota: Admin (sin limitaciones)"
                : !user
                  ? "Inicia sesión para convertir y guardar (1/día gratis · 5/día suscriptores)"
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
          <label className="block text-sm font-medium text-osap-ink" htmlFor="omr-pdf-input">
            Subir fichero PDF musical (máx. 40 MB)
          </label>
          <input
            id="omr-pdf-input"
            type="file"
            accept="application/pdf,.pdf"
            onChange={(e) => void onFileChange(e.target.files?.[0] ?? null)}
            className="mt-1.5 block w-full rounded-lg border border-osap-border bg-osap-bg p-2 text-sm text-osap-ink"
          />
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
            {file ? (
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
            disabled={submitting || (!file && !catalogPdfUrl)}
            className="rounded-lg bg-osap-accent px-4 py-2 text-sm font-semibold text-white hover:opacity-95 disabled:opacity-50"
          >
            {submitting ? "Enviando a la cola OMR…" : "Iniciar conversión PDF → MusicXML"}
          </button>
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
                    : "Error"}
            </span>
          </div>

          {activeJob.status === "running" || activeJob.status === "queued" ? (
            <div className="space-y-1">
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
              <p className="text-xs text-osap-muted">
                No se ha colgado: puedes dejar esta pestaña abierta o volver más tarde desde «Mis conversiones».
              </p>
            </div>
          ) : null}

          {activeJob.status === "failed" ? (
            <p className="text-sm text-red-600">{activeJob.error || "Error durante la conversión."}</p>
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
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() =>
                    void openProtectedBlob(
                      `/api/v1/omr/jobs/${encodeURIComponent(activeJob.job_id)}/visual-diff`,
                      "text/html; charset=utf-8",
                    )
                  }
                  className="rounded-lg border border-osap-accent px-3 py-1.5 text-xs font-semibold text-osap-accent hover:bg-osap-accent-soft"
                >
                  Abrir Comparador Visual (compás a compás) ↗
                </button>
                <button
                  type="button"
                  onClick={() =>
                    void openProtectedBlob(
                      `/api/v1/omr/jobs/${encodeURIComponent(activeJob.job_id)}/musicxml?download=1`,
                      "application/vnd.recordare.musicxml+xml",
                      `${activeJob.filename.replace(/\.pdf$/i, "")}.musicxml`,
                    )
                  }
                  className="rounded-lg bg-osap-accent px-3 py-1.5 text-xs font-semibold text-white hover:opacity-95"
                >
                  Descargar MusicXML (.musicxml)
                </button>
              </div>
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
                        className="rounded bg-osap-accent px-2 py-1 font-medium text-white"
                      >
                        Descargar MXL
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
    </div>
  );
}

export default ConvertPdfPage;
