import { useEffect, useState } from "react";
import { useStudioI18n } from "../i18n/studioTranslations";
import { useAuth } from "../state/auth";

interface ChorusWorkSummary {
  id: string;
  title: string;
  composer?: string | null;
  status: string;
}

interface ChorusSpaceTarget {
  space_id: string;
  name: string;
  space_type: string;
  group_id?: string | null;
  works: ChorusWorkSummary[];
}

interface ChorusPublishPanelProps {
  jobId: string;
  filename: string;
  viewToken?: string;
  preferredSpaceId?: string | null;
  preferredGroupId?: string | null;
  onClose: () => void;
}

export function getChorusBaseUrl(): string {
  if (typeof window !== "undefined") {
    const h = window.location.hostname;
    if (h === "localhost" || h === "127.0.0.1" || h === "osap-app") {
      return "http://127.0.0.1:8002";
    }
  }
  return "https://chorus.openmusicrepository.com";
}

function cleanTitle(filename: string): string {
  return filename
    .replace(/\.(pdf|musicxml|mxl|xml)$/i, "")
    .replace(/_assembled$/i, "")
    .replace(/_/g, " ")
    .trim();
}

export function ChorusPublishPanel({
  jobId,
  filename,
  viewToken,
  preferredSpaceId,
  preferredGroupId,
  onClose,
}: ChorusPublishPanelProps) {
  const { st } = useStudioI18n();
  const token = useAuth((s) => s.accessToken);
  const chorusBase = getChorusBaseUrl();

  const [loading, setLoading] = useState(true);
  const [spaces, setSpaces] = useState<ChorusSpaceTarget[]>([]);
  const [spaceId, setSpaceId] = useState("");
  const [mode, setMode] = useState<"new" | "existing">("new");
  const [workTitle, setWorkTitle] = useState(() => cleanTitle(filename));
  const [existingWorkId, setExistingWorkId] = useState("");
  const [includeXml, setIncludeXml] = useState(true);
  const [includePdf, setIncludePdf] = useState(true);
  const [includeAudio, setIncludeAudio] = useState(false);
  const [visibility, setVisibility] = useState<"preparing" | "published">("published");

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [publishedCount, setPublishedCount] = useState<number | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    const headers: Record<string, string> = {};
    if (token) headers.Authorization = `Bearer ${token}`;

    fetch(`${chorusBase}/api/v1/studio/targets`, { headers })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((data) => {
        if (cancelled) return;
        const list = Array.isArray(data?.spaces) ? (data.spaces as ChorusSpaceTarget[]) : [];
        setSpaces(list);
        if (list.length > 0) {
          const picked =
            (preferredSpaceId && list.find((s) => s.space_id === preferredSpaceId)) ||
            (preferredGroupId && list.find((s) => s.group_id === preferredGroupId)) ||
            list.find((s) => s.space_type === "group") ||
            list[0];
          if (picked) {
            setSpaceId(picked.space_id);
            if (picked.works.length > 0) setExistingWorkId(picked.works[0]?.id ?? "");
          }
        }
      })
      .catch(() => {
        if (!cancelled) setSpaces([]);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [chorusBase, token, preferredSpaceId, preferredGroupId]);

  const currentSpace = spaces.find((s) => s.space_id === spaceId) ?? null;

  useEffect(() => {
    if (currentSpace && currentSpace.works.length > 0) {
      setExistingWorkId((prev) =>
        currentSpace.works.some((w) => w.id === prev) ? prev : (currentSpace.works[0]?.id ?? ""),
      );
    } else {
      setExistingWorkId("");
      if (mode === "existing") setMode("new");
    }
  }, [currentSpace, mode]);

  const handlePublish = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token || !spaceId) return;
    if (!includeXml && !includePdf && !includeAudio) {
      setError("Selecciona al menos un archivo para adjuntar.");
      return;
    }
    if (mode === "new" && !workTitle.trim()) {
      setError("Indica un título para la obra.");
      return;
    }
    setBusy(true);
    setError(null);
    setPublishedCount(null);
    try {
      const authHeaders: Record<string, string> = { Authorization: `Bearer ${token}` };
      const vtQs = viewToken ? `&vt=${encodeURIComponent(viewToken)}` : "";
      const stem = cleanTitle(filename).replace(/[^\w\-. ]+/g, "_") || "partitura";

      // 1. Descargar los ficheros elegidos desde osap-api
      const uploads: Array<{ blob: Blob; name: string; purpose: string; part_label: string }> = [];
      if (includeXml) {
        const r = await fetch(
          `/api/v1/omr/jobs/${encodeURIComponent(jobId)}/musicxml?download=1${vtQs}`,
          { headers: authHeaders },
        );
        if (!r.ok) throw new Error(`No se pudo obtener el .musicxml (HTTP ${r.status})`);
        uploads.push({
          blob: await r.blob(),
          name: `${stem}.musicxml`,
          purpose: "score",
          part_label: "MusicXML (Estudio OSAP)",
        });
      }
      if (includePdf) {
        const r = await fetch(
          `/api/v1/omr/jobs/${encodeURIComponent(jobId)}/rendered-pdf?download=1${vtQs}`,
          { headers: authHeaders },
        );
        if (r.ok) {
          uploads.push({
            blob: await r.blob(),
            name: `${stem}.pdf`,
            purpose: "score",
            part_label: "PDF (Estudio OSAP)",
          });
        }
      }
      if (includeAudio) {
        const r = await fetch(
          `/api/v1/omr/jobs/${encodeURIComponent(jobId)}/audio?mode=tutti&download=1${vtQs}`,
          { headers: authHeaders },
        );
        if (r.ok) {
          uploads.push({
            blob: await r.blob(),
            name: `${stem}_tutti.mp3`,
            purpose: "audio",
            part_label: "Tutti (Estudio OSAP)",
          });
        }
      }
      if (uploads.length === 0) {
        throw new Error("No se pudo recuperar ningún archivo del taller.");
      }

      // 2. Crear o usar obra en Chorus
      let targetWorkId = existingWorkId;
      if (mode === "new") {
        const cr = await fetch(
          `${chorusBase}/api/v1/spaces/${encodeURIComponent(spaceId)}/preparation-works`,
          {
            method: "POST",
            headers: { ...authHeaders, "Content-Type": "application/json" },
            body: JSON.stringify({
              title: workTitle.trim(),
              destination_type: "repertoire",
              notes: "Generado desde Estudio OSAP",
            }),
          },
        );
        if (!cr.ok) throw new Error(`No se pudo crear la obra en Chorus (HTTP ${cr.status})`);
        const created = await cr.json();
        targetWorkId = String(created.id);
      }

      // 3. Ajustar visibilidad (preparing = solo director, published = todos los miembros)
      await fetch(
        `${chorusBase}/api/v1/spaces/${encodeURIComponent(spaceId)}/preparation-works/${encodeURIComponent(targetWorkId)}`,
        {
          method: "PATCH",
          headers: { ...authHeaders, "Content-Type": "application/json" },
          body: JSON.stringify({ status: visibility }),
        },
      );

      // 4. Subir archivos a la obra en Chorus
      const fd = new FormData();
      const partsMeta = uploads.map((u) => ({ purpose: u.purpose, part_label: u.part_label }));
      for (const u of uploads) {
        fd.append("files", new File([u.blob], u.name, { type: u.blob.type || "application/octet-stream" }));
      }
      fd.append("parts", JSON.stringify(partsMeta));

      const ur = await fetch(
        `${chorusBase}/api/v1/spaces/${encodeURIComponent(spaceId)}/preparation-works/${encodeURIComponent(targetWorkId)}/uploads`,
        {
          method: "POST",
          headers: authHeaders,
          body: fd,
        },
      );
      if (!ur.ok) throw new Error(`Error subiendo archivos a Chorus (HTTP ${ur.status})`);
      setPublishedCount(uploads.length);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Error publicando en Chorus.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <form
      onSubmit={(e) => void handlePublish(e)}
      className="space-y-3 rounded-lg border border-teal-300 bg-teal-50/50 p-3.5 text-xs"
    >
      <div className="flex items-center justify-between gap-2">
        <h4 className="font-semibold text-teal-950">{st("chorus.panelTitle")}</h4>
        <button type="button" onClick={onClose} className="text-osap-muted hover:text-osap-ink">
          {st("files.close")}
        </button>
      </div>

      {loading ? (
        <p className="text-osap-muted">{st("chorus.loadingSpaces")}</p>
      ) : spaces.length === 0 ? (
        <div className="space-y-2">
          <p className="text-osap-muted">{st("chorus.noSpaces")}</p>
          <a
            href={`${chorusBase}/alta.html`}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-block rounded-lg border border-teal-700 px-3 py-1 font-semibold text-teal-900 hover:bg-teal-100"
          >
            {st("chorus.bannerCta")}
          </a>
        </div>
      ) : (
        <>
          <div>
            <label className="block text-[11px] font-medium text-osap-muted" htmlFor="chorus-space-select">
              {st("chorus.spaceLabel")}
            </label>
            <select
              id="chorus-space-select"
              value={spaceId}
              onChange={(e) => setSpaceId(e.target.value)}
              className="mt-1 w-full rounded border border-osap-border bg-white px-2.5 py-1.5 text-xs text-osap-ink"
            >
              {spaces.map((s) => (
                <option key={s.space_id} value={s.space_id}>
                  {s.name} ({s.space_type === "personal" ? "Personal" : "Coro / Grupo"})
                </option>
              ))}
            </select>
          </div>

          <div className="flex flex-wrap gap-3">
            <label className="flex items-center gap-1.5 font-medium">
              <input type="radio" checked={mode === "new"} onChange={() => setMode("new")} />
              {st("chorus.modeNew")}
            </label>
            {currentSpace && currentSpace.works.length > 0 ? (
              <label className="flex items-center gap-1.5 font-medium">
                <input type="radio" checked={mode === "existing"} onChange={() => setMode("existing")} />
                {st("chorus.modeExisting")}
              </label>
            ) : null}
          </div>

          {mode === "new" ? (
            <input
              type="text"
              value={workTitle}
              onChange={(e) => setWorkTitle(e.target.value)}
              placeholder={st("chorus.workTitlePlaceholder")}
              className="w-full rounded border border-osap-border bg-white px-2.5 py-1.5 text-xs"
            />
          ) : (
            <select
              value={existingWorkId}
              onChange={(e) => setExistingWorkId(e.target.value)}
              aria-label={st("chorus.selectWork")}
              className="w-full rounded border border-osap-border bg-white px-2.5 py-1.5 text-xs"
            >
              {(currentSpace?.works ?? []).map((w) => (
                <option key={w.id} value={w.id}>
                  {w.title}
                </option>
              ))}
            </select>
          )}

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <span className="block text-[11px] font-medium text-osap-muted">{st("chorus.filesLabel")}</span>
              <label className="flex items-center gap-1.5">
                <input type="checkbox" checked={includeXml} onChange={(e) => setIncludeXml(e.target.checked)} />
                {st("chorus.fileXml")}
              </label>
              <label className="flex items-center gap-1.5">
                <input type="checkbox" checked={includePdf} onChange={(e) => setIncludePdf(e.target.checked)} />
                {st("chorus.filePdf")}
              </label>
              <label className="flex items-center gap-1.5">
                <input type="checkbox" checked={includeAudio} onChange={(e) => setIncludeAudio(e.target.checked)} />
                {st("chorus.fileAudio")}
              </label>
            </div>

            <div className="space-y-1">
              <span className="block text-[11px] font-medium text-osap-muted">{st("chorus.visibilityLabel")}</span>
              <label className="flex items-center gap-1.5">
                <input
                  type="radio"
                  checked={visibility === "published"}
                  onChange={() => setVisibility("published")}
                />
                {st("chorus.visPublished")}
              </label>
              <label className="flex items-center gap-1.5">
                <input
                  type="radio"
                  checked={visibility === "preparing"}
                  onChange={() => setVisibility("preparing")}
                />
                {st("chorus.visPreparing")}
              </label>
            </div>
          </div>

          {error ? (
            <p className="rounded border border-red-200 bg-red-50 px-2.5 py-1.5 text-red-700">{error}</p>
          ) : null}

          {publishedCount !== null ? (
            <p className="rounded border border-emerald-300 bg-emerald-100 px-2.5 py-1.5 text-emerald-950">
              {st("chorus.publishedOk", { count: publishedCount })}{" "}
              <a
                href={`${chorusBase}/#dashboard-repertorio`}
                target="_blank"
                rel="noopener noreferrer"
                className="font-semibold underline"
              >
                {st("chorus.openChorus")}
              </a>
            </p>
          ) : null}

          <button
            type="submit"
            disabled={busy}
            className="rounded-lg bg-teal-800 px-3.5 py-1.5 font-semibold text-white hover:bg-teal-900 disabled:opacity-50"
          >
            {busy ? st("chorus.publishing") : st("chorus.publishAction")}
          </button>
        </>
      )}
    </form>
  );
}
