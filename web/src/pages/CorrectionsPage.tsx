import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { apiClient } from "../api/ApiClient";
import type { CorrectionRequestRead, Epoch, Genre } from "../api/types";
import { Button } from "../components/Button";
import { Spinner } from "../components/Spinner";
import { useOidcLogin } from "../components/useOidcLogin";
import { useAuth } from "../state/auth";

type Kind = "contact" | "source" | "composer" | "work" | "representation";

const KIND_LABEL: Record<Kind, string> = {
  contact: "Contacto",
  source: "Fuente / proveedor",
  composer: "Compositor / Persona",
  work: "Obra",
  representation: "Representación",
};

interface WorkForm {
  title: string;
  composer: string;
  catalogue: string;
  year: string;
  epoch: string;
  genre: string;
  instrumentation: string;
}

interface ComposerForm {
  name: string;
  given_name: string;
  family_name: string;
  birth_year: string;
  death_year: string;
  biography_nationality: string;
  biography_era: string;
  biography_summary: string;
}

const EMPTY_WORK: WorkForm = {
  title: "",
  composer: "",
  catalogue: "",
  year: "",
  epoch: "",
  genre: "",
  instrumentation: "",
};

const EMPTY_COMPOSER: ComposerForm = {
  name: "",
  given_name: "",
  family_name: "",
  birth_year: "",
  death_year: "",
  biography_nationality: "",
  biography_era: "",
  biography_summary: "",
};

function computeDiff<T extends Record<string, string>>(
  initial: T,
  current: T,
): { fields: string[]; before: Record<string, string>; after: Record<string, string> } {
  const fields: string[] = [];
  const before: Record<string, string> = {};
  const after: Record<string, string> = {};
  for (const key of Object.keys(initial)) {
    const a = (initial[key] ?? "").trim();
    const b = (current[key] ?? "").trim();
    if (a !== b) {
      fields.push(key);
      before[key] = a;
      after[key] = b;
    }
  }
  return { fields, before, after };
}

export function CorrectionsPage() {
  const [params] = useSearchParams();
  const arrivedKind = params.get("kind") as Kind | null;
  const initialKind: Kind =
    arrivedKind === "source" ||
    arrivedKind === "composer" ||
    arrivedKind === "work" ||
    arrivedKind === "representation" ||
    arrivedKind === "contact"
      ? arrivedKind
      : "contact";
  const arrivedEntity = params.get("entity_id") || "";
  const [kind, setKind] = useState<Kind>(initialKind);
  const entityId = kind === arrivedKind ? arrivedEntity : "";
  const [message, setMessage] = useState("");
  const [contactEmail, setContactEmail] = useState("");
  const [status, setStatus] = useState<"idle" | "sending" | "sent" | "error">("idle");
  const [result, setResult] = useState<CorrectionRequestRead | null>(null);
  const [error, setError] = useState("");
  const isAuthenticated = useAuth((s) => s.isAuthenticated());
  const { start: startLogin } = useOidcLogin();

  // Ficha estructurada editable para obra / compositor + catálogos de selects.
  const [loadingSheet, setLoadingSheet] = useState(false);
  const [epochs, setEpochs] = useState<Epoch[]>([]);
  const [genres, setGenres] = useState<Genre[]>([]);
  const [initialWork, setInitialWork] = useState<WorkForm>(EMPTY_WORK);
  const [workForm, setWorkForm] = useState<WorkForm>(EMPTY_WORK);
  const [initialComposer, setInitialComposer] = useState<ComposerForm>(EMPTY_COMPOSER);
  const [composerForm, setComposerForm] = useState<ComposerForm>(EMPTY_COMPOSER);

  useEffect(() => {
    if (!isAuthenticated || !entityId) return;
    if (kind !== "work" && kind !== "composer") return;
    let cancelled = false;
    setLoadingSheet(true);
    void (async () => {
      try {
        if (kind === "work") {
          const [pub, ep, gn] = await Promise.all([
            apiClient.getPublicWork(entityId),
            apiClient.getEpochs().catch(() => [] as Epoch[]),
            apiClient.getGenres().catch(() => [] as Genre[]),
          ]);
          if (cancelled) return;
          setEpochs(ep);
          setGenres(gn);
          const loaded: WorkForm = {
            title: pub.work.title ?? "",
            composer: pub.work.composer ?? "",
            catalogue: pub.work.catalogue ?? "",
            year: pub.work.year != null ? String(pub.work.year) : "",
            epoch: "",
            genre: "",
            instrumentation: pub.work.instrumentation ?? "",
          };
          setInitialWork(loaded);
          setWorkForm(loaded);
        } else if (kind === "composer") {
          const [comp, ep] = await Promise.all([
            apiClient.getComposer(entityId),
            apiClient.getEpochs().catch(() => [] as Epoch[]),
          ]);
          if (cancelled) return;
          setEpochs(ep);
          const loaded: ComposerForm = {
            name: comp.name ?? "",
            given_name: comp.given_name ?? "",
            family_name: comp.family_name ?? "",
            birth_year: comp.birth_year ?? "",
            death_year: comp.death_year ?? "",
            biography_nationality: (comp as { biography_nationality?: string | null }).biography_nationality ?? "",
            biography_era: comp.biography_era ?? "",
            biography_summary: comp.biography_summary ?? "",
          };
          setInitialComposer(loaded);
          setComposerForm(loaded);
        }
      } catch {
        // Si no se pudo precargar la ficha, el usuario sigue pudiendo enviar comentario libre.
      } finally {
        if (!cancelled) setLoadingSheet(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isAuthenticated, kind, entityId]);

  const submit = async () => {
    if (kind !== "contact" && !isAuthenticated) {
      setError("Inicia sesión para proponer una corrección.");
      setStatus("error");
      return;
    }
    if (kind !== "contact" && !entityId.trim()) {
      setError("Selecciona «Sugerir una modificación» en la ficha de la entidad para enviar la corrección.");
      setStatus("error");
      return;
    }
    const diff =
      kind === "work"
        ? computeDiff(initialWork as unknown as Record<string, string>, workForm as unknown as Record<string, string>)
        : kind === "composer"
          ? computeDiff(
              initialComposer as unknown as Record<string, string>,
              composerForm as unknown as Record<string, string>,
            )
          : { fields: [], before: {}, after: {} };

    if (!message.trim() && diff.fields.length === 0) {
      setError("Modifica algún campo de la ficha o escribe un comentario para el administrador.");
      setStatus("error");
      return;
    }

    setStatus("sending");
    setError("");
    try {
      const created =
        kind === "contact"
          ? await apiClient.submitContact(message, contactEmail || undefined)
          : await apiClient.submitCorrection({
              kind: kind as "source" | "composer" | "work" | "representation",
              entity_id: entityId.trim(),
              field: diff.fields.length > 0 ? diff.fields.join(",") : undefined,
              current_value: diff.fields.length > 0 ? JSON.stringify(diff.before) : undefined,
              proposed_value: diff.fields.length > 0 ? JSON.stringify(diff.after) : undefined,
              message: message.trim() || `Propuesta de modificación en: ${diff.fields.join(", ")}`,
            });
      setResult(created);
      setStatus("sent");
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo enviar la solicitud.");
      setStatus("error");
    }
  };

  if (kind !== "contact" && !isAuthenticated) {
    return (
      <div className="mx-auto max-w-2xl space-y-6 px-4 py-8">
        <Link to="/" className="text-sm text-osap-accent hover:underline">
          ← Volver
        </Link>
        <header>
          <h1 className="text-2xl font-semibold">Contacto y correcciones</h1>
          <p className="mt-2 text-sm text-osap-muted">
            Para proponer una corrección de datos del catálogo necesitas una cuenta. El
            contacto general está disponible en el menú.
          </p>
        </header>
        <section className="space-y-4 rounded-lg border border-osap-border bg-white p-5">
          <p className="text-sm text-osap-muted">Inicia sesión para continuar.</p>
          <Button onClick={() => void startLogin()}>Iniciar sesión</Button>
        </section>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-3xl space-y-6 px-4 py-8">
      <Link to="/" className="text-sm text-osap-accent hover:underline">
        ← Volver
      </Link>
      <header>
        <h1 className="text-2xl font-semibold">
          {kind === "contact" ? "Contacto" : `Sugerir modificación — ${KIND_LABEL[kind]}`}
        </h1>
        <p className="mt-2 text-sm text-osap-muted">
          {kind === "work" || kind === "composer"
            ? "Edita los campos que consideres incorrectos y añade un comentario para el administrador. Los cambios quedan pendientes de revisión y no modifican el catálogo automáticamente."
            : "Contacta con el proyecto o propón una corrección de datos del catálogo. Las solicitudes quedan pendientes de revisión."}
        </p>
      </header>

      <section className="space-y-4 rounded-lg border border-osap-border bg-white p-5">
        {arrivedKind && arrivedEntity ? (
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded-full border border-osap-accent bg-osap-accent-soft px-3 py-1 text-sm font-medium text-osap-accent">
              {KIND_LABEL[kind]}
            </span>
            <span className="text-xs text-osap-muted">ID: {entityId}</span>
          </div>
        ) : (
          <div className="flex flex-wrap gap-2">
            {(Object.keys(KIND_LABEL) as Kind[]).map((k) => (
              <button
                key={k}
                type="button"
                onClick={() => setKind(k)}
                className={`rounded-full border px-3 py-1 text-xs ${
                  kind === k
                    ? "border-osap-accent bg-osap-accent-soft font-medium text-osap-accent"
                    : "border-osap-border text-osap-muted hover:text-osap-ink"
                }`}
              >
                {KIND_LABEL[k]}
              </button>
            ))}
          </div>
        )}

        {loadingSheet ? (
          <Spinner />
        ) : kind === "work" && entityId ? (
          <div className="space-y-3 rounded-lg border border-osap-border bg-osap-surface/40 p-4">
            <h2 className="text-sm font-semibold">Ficha de la obra (edita solo lo que quieras corregir)</h2>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="text-sm sm:col-span-2">
                <span className="block font-medium">Título</span>
                <input
                  type="text"
                  value={workForm.title}
                  onChange={(e) => setWorkForm({ ...workForm, title: e.target.value })}
                  className="mt-1 w-full rounded border border-osap-border bg-white px-2.5 py-1.5 text-sm"
                />
              </label>
              <label className="text-sm">
                <span className="block font-medium">Compositor</span>
                <input
                  type="text"
                  value={workForm.composer}
                  onChange={(e) => setWorkForm({ ...workForm, composer: e.target.value })}
                  className="mt-1 w-full rounded border border-osap-border bg-white px-2.5 py-1.5 text-sm"
                />
              </label>
              <label className="text-sm">
                <span className="block font-medium">Catálogo (BWV, KV, Op.…)</span>
                <input
                  type="text"
                  value={workForm.catalogue}
                  onChange={(e) => setWorkForm({ ...workForm, catalogue: e.target.value })}
                  className="mt-1 w-full rounded border border-osap-border bg-white px-2.5 py-1.5 text-sm"
                />
              </label>
              <label className="text-sm">
                <span className="block font-medium">Año de composición</span>
                <input
                  type="text"
                  value={workForm.year}
                  onChange={(e) => setWorkForm({ ...workForm, year: e.target.value })}
                  placeholder="Ej. 1787"
                  className="mt-1 w-full rounded border border-osap-border bg-white px-2.5 py-1.5 text-sm"
                />
              </label>
              <label className="text-sm">
                <span className="block font-medium">Época</span>
                <select
                  value={workForm.epoch}
                  onChange={(e) => setWorkForm({ ...workForm, epoch: e.target.value })}
                  className="mt-1 w-full rounded border border-osap-border bg-white px-2.5 py-1.5 text-sm"
                >
                  <option value="">— Sin cambios / Seleccionar época —</option>
                  {epochs.map((ep) => (
                    <option key={ep.id} value={ep.title}>
                      {ep.title}
                    </option>
                  ))}
                </select>
              </label>
              <label className="text-sm">
                <span className="block font-medium">Género</span>
                <select
                  value={workForm.genre}
                  onChange={(e) => setWorkForm({ ...workForm, genre: e.target.value })}
                  className="mt-1 w-full rounded border border-osap-border bg-white px-2.5 py-1.5 text-sm"
                >
                  <option value="">— Sin cambios / Seleccionar género —</option>
                  {genres.map((g) => (
                    <option key={g.id} value={g.name}>
                      {g.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="text-sm sm:col-span-2">
                <span className="block font-medium">Instrumentación</span>
                <input
                  type="text"
                  value={workForm.instrumentation}
                  onChange={(e) => setWorkForm({ ...workForm, instrumentation: e.target.value })}
                  placeholder="Ej. Coro SATB, órgano"
                  className="mt-1 w-full rounded border border-osap-border bg-white px-2.5 py-1.5 text-sm"
                />
              </label>
            </div>
          </div>
        ) : kind === "composer" && entityId ? (
          <div className="space-y-3 rounded-lg border border-osap-border bg-osap-surface/40 p-4">
            <h2 className="text-sm font-semibold">Ficha de la persona (edita solo lo que quieras corregir)</h2>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="text-sm sm:col-span-2">
                <span className="block font-medium">Nombre completo</span>
                <input
                  type="text"
                  value={composerForm.name}
                  onChange={(e) => setComposerForm({ ...composerForm, name: e.target.value })}
                  className="mt-1 w-full rounded border border-osap-border bg-white px-2.5 py-1.5 text-sm"
                />
              </label>
              <label className="text-sm">
                <span className="block font-medium">Nombre de pila</span>
                <input
                  type="text"
                  value={composerForm.given_name}
                  onChange={(e) => setComposerForm({ ...composerForm, given_name: e.target.value })}
                  className="mt-1 w-full rounded border border-osap-border bg-white px-2.5 py-1.5 text-sm"
                />
              </label>
              <label className="text-sm">
                <span className="block font-medium">Apellidos</span>
                <input
                  type="text"
                  value={composerForm.family_name}
                  onChange={(e) => setComposerForm({ ...composerForm, family_name: e.target.value })}
                  className="mt-1 w-full rounded border border-osap-border bg-white px-2.5 py-1.5 text-sm"
                />
              </label>
              <label className="text-sm">
                <span className="block font-medium">Año de nacimiento</span>
                <input
                  type="text"
                  value={composerForm.birth_year}
                  onChange={(e) => setComposerForm({ ...composerForm, birth_year: e.target.value })}
                  placeholder="Ej. 1685"
                  className="mt-1 w-full rounded border border-osap-border bg-white px-2.5 py-1.5 text-sm"
                />
              </label>
              <label className="text-sm">
                <span className="block font-medium">Año de defunción</span>
                <input
                  type="text"
                  value={composerForm.death_year}
                  onChange={(e) => setComposerForm({ ...composerForm, death_year: e.target.value })}
                  placeholder="Ej. 1750"
                  className="mt-1 w-full rounded border border-osap-border bg-white px-2.5 py-1.5 text-sm"
                />
              </label>
              <label className="text-sm">
                <span className="block font-medium">Nacionalidad</span>
                <input
                  type="text"
                  value={composerForm.biography_nationality}
                  onChange={(e) =>
                    setComposerForm({ ...composerForm, biography_nationality: e.target.value })
                  }
                  placeholder="Ej. Española, Alemana…"
                  className="mt-1 w-full rounded border border-osap-border bg-white px-2.5 py-1.5 text-sm"
                />
              </label>
              <label className="text-sm">
                <span className="block font-medium">Época / Era</span>
                <select
                  value={composerForm.biography_era}
                  onChange={(e) => setComposerForm({ ...composerForm, biography_era: e.target.value })}
                  className="mt-1 w-full rounded border border-osap-border bg-white px-2.5 py-1.5 text-sm"
                >
                  <option value="">— Seleccionar época —</option>
                  {composerForm.biography_era &&
                    !epochs.some((ep) => ep.title === composerForm.biography_era) && (
                      <option value={composerForm.biography_era}>{composerForm.biography_era}</option>
                    )}
                  {epochs.map((ep) => (
                    <option key={ep.id} value={ep.title}>
                      {ep.title}
                    </option>
                  ))}
                </select>
              </label>
              <label className="text-sm sm:col-span-2">
                <span className="block font-medium">Biografía (resumen)</span>
                <textarea
                  rows={4}
                  value={composerForm.biography_summary}
                  onChange={(e) =>
                    setComposerForm({ ...composerForm, biography_summary: e.target.value })
                  }
                  className="mt-1 w-full rounded border border-osap-border bg-white px-2.5 py-1.5 text-sm"
                />
              </label>
            </div>
          </div>
        ) : null}

        {kind === "contact" && (
          <label className="block text-sm">
            <span className="block font-medium">Tu correo de contacto (opcional)</span>
            <input
              type="email"
              value={contactEmail}
              onChange={(e) => setContactEmail(e.target.value)}
              placeholder="tu@correo.com"
              className="mt-1 w-full rounded border border-osap-border px-3 py-2 text-sm"
            />
          </label>
        )}

        <label className="block text-sm">
          <span className="block font-medium">
            {kind === "contact" ? "Mensaje" : "Comentario para el administrador (fuente, motivo del cambio…)"}
          </span>
          <textarea
            rows={4}
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            placeholder={
              kind === "contact"
                ? "Escribe tu consulta…"
                : "Explica brevemente el motivo o fuente de la corrección…"
            }
            className="mt-1 w-full rounded border border-osap-border px-3 py-2 text-sm"
          />
        </label>

        {error && <p className="text-sm text-red-700">{error}</p>}
        {status === "sent" && result ? (
          <div className="rounded border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-900">
            Solicitud registrada (#{result.id}). El equipo de administración la revisará antes de aplicarla al catálogo.
          </div>
        ) : (
          <Button disabled={status === "sending"} onClick={() => void submit()}>
            {status === "sending" ? "Enviando…" : "Enviar solicitud"}
          </Button>
        )}
      </section>
    </div>
  );
}
