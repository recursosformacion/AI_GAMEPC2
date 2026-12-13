// Página pública "Para compositores / Reclama tu ficha" (/para-compositores y /for-composers):
// permite a compositores vivos y editores contemporáneos vincular su web oficial como fuente
// primaria (quality=100, por delante de mirrors como IMSLP o CPDL) y verificar su perfil.

import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { apiClient } from "../api/ApiClient";
import { PageHero } from "../components/PageHero";
import { useOidcLogin } from "../components/useOidcLogin";
import { useAuth } from "../state/auth";

export function ForComposersPage() {
  const authenticated = useAuth((s) => s.isAuthenticated());
  const { start: startLogin } = useOidcLogin();

  const [composerName, setComposerName] = useState("");
  const [websiteUrl, setWebsiteUrl] = useState("");
  const [licenseNote, setLicenseNote] = useState("");
  const [notes, setNotes] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [success, setSuccess] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!composerName.trim() || !websiteUrl.trim()) {
      setError("Indica tu nombre de compositor y la URL oficial de tu catálogo o web.");
      return;
    }
    setSubmitting(true);
    setError(null);
    setSuccess(false);
    try {
      const description = [
        `[RECLAMACIÓN COMPOSITOR / FUENTE PRIMARIA]`,
        `Compositor: ${composerName.trim()}`,
        licenseNote.trim() ? `Licencia habitual: ${licenseNote.trim()}` : null,
        notes.trim() ? `Notas / obras: ${notes.trim()}` : null,
      ]
        .filter(Boolean)
        .join("\n");
      await apiClient.suggestSource({
        name: `Web oficial — ${composerName.trim()}`,
        type: "composer_primary",
        location: websiteUrl.trim(),
        mapping: {
          composer: composerName.trim(),
          license: licenseNote.trim() || null,
          notes: notes.trim() || null,
          description,
        },
      });
      setSuccess(true);
      setComposerName("");
      setWebsiteUrl("");
      setLicenseNote("");
      setNotes("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo enviar la solicitud.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-8">
      <PageHero
        eyebrow="Para compositores y editores"
        title="Reclama tu ficha y enlaza tu web como fuente primaria"
        subtitle="Si tus obras libres o bajo Creative Commons aparecen en OpenMusicRepository a través de mirrors (CPDL, IMSLP, etc.), ponemos tu web oficial en primer lugar y enlazamos directamente tus partituras."
        pills={[
          "Fuente primaria prioritaria",
          "Licencia y atribución claras",
          "Gratis para compositores",
        ]}
      >
        <div className="flex flex-wrap gap-2 text-xs">
          <a
            href="#reclamar-ficha"
            className="rounded-full bg-white px-3.5 py-1.5 font-semibold text-osap-ink hover:bg-white/90"
          >
            Solicitar enlace primario ↓
          </a>
          <Link
            to="/composers"
            className="rounded-full bg-white/15 px-3.5 py-1.5 font-medium text-white hover:bg-white/25"
          >
            Buscar mi ficha de compositor →
          </Link>
        </div>
      </PageHero>

      <section className="grid gap-4 md:grid-cols-3">
        <article className="rounded-xl border border-osap-border bg-osap-surface p-5">
          <p className="text-xs font-semibold uppercase tracking-wide text-osap-accent">
            1. Tu web siempre primero
          </p>
          <h2 className="mt-1 font-display text-lg font-semibold text-osap-ink">
            Prioridad sobre mirrors
          </h2>
          <p className="mt-2 text-sm text-osap-muted">
            Cuando tus partituras están alojadas en tu propia web, la mostramos como fuente
            primaria por delante de copias en terceros, dirigiendo tráfico directo a tu catálogo.
          </p>
        </article>
        <article className="rounded-xl border border-osap-border bg-osap-surface p-5">
          <p className="text-xs font-semibold uppercase tracking-wide text-osap-accent">
            2. Ficha completa y verificada
          </p>
          <h2 className="mt-1 font-display text-lg font-semibold text-osap-ink">
            Biografía, web y licencia
          </h2>
          <p className="mt-2 text-sm text-osap-muted">
            Completamos tu perfil de compositor con enlace oficial, biografía y condiciones de uso
            (CC BY, CC BY-SA, dominio público o autorización directa).
          </p>
        </article>
        <article className="rounded-xl border border-osap-border bg-osap-surface p-5">
          <p className="text-xs font-semibold uppercase tracking-wide text-osap-accent">
            3. Más intérpretes y coros
          </p>
          <h2 className="mt-1 font-display text-lg font-semibold text-osap-ink">
            Estudio por cuerdas en Chorus
          </h2>
          <p className="mt-2 text-sm text-osap-muted">
            Si publicas MusicXML, MEI o MIDI, los coros e instrumentistas pueden localizar tus obras
            por orgánico vocal y practicarlas en{" "}
            <a
              href="https://chorus.openmusicrepository.com"
              target="_blank"
              rel="noreferrer"
              className="text-osap-accent underline"
            >
              Chorus
            </a>
            .
          </p>
        </article>
      </section>

      <section
        id="reclamar-ficha"
        className="rounded-xl border border-osap-border bg-osap-surface p-6"
      >
        <h2 className="font-display text-xl font-semibold text-osap-ink">
          Solicitar vinculación de fuente primaria
        </h2>
        <p className="mt-1 text-sm text-osap-muted">
          Envíanos la dirección de tu catálogo o página de obras. Revisamos cada solicitud
          manualmente y enlazamos tus páginas oficiales en el índice.
        </p>

        {!authenticated ? (
          <div className="mt-4 rounded-lg border border-osap-border bg-osap-bg/60 p-4 text-sm">
            <p className="text-osap-ink">
              Inicia sesión para enviar tu solicitud desde aquí, o escríbenos directamente a{" "}
              <a
                href="mailto:contact@openmusicrepository.com?subject=Primary%20source%20request%20-%20Composer%20profile"
                className="font-medium text-osap-accent underline"
              >
                contact@openmusicrepository.com
              </a>
              .
            </p>
            <button
              type="button"
              onClick={() => void startLogin()}
              className="mt-3 rounded-md bg-osap-accent px-4 py-2 text-sm font-medium text-white hover:bg-osap-accent/90"
            >
              Iniciar sesión para enviar solicitud
            </button>
          </div>
        ) : (
          <form onSubmit={(e) => void handleSubmit(e)} className="mt-4 space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="flex flex-col gap-1 text-xs font-medium text-osap-muted">
                Nombre del compositor / editor *
                <input
                  type="text"
                  required
                  value={composerName}
                  onChange={(e) => setComposerName(e.target.value)}
                  placeholder="Ej. Christoph Dalitz"
                  className="rounded-md border border-osap-border bg-osap-bg px-3 py-2 text-sm text-osap-ink"
                />
              </label>
              <label className="flex flex-col gap-1 text-xs font-medium text-osap-muted">
                Web oficial o catálogo de obras *
                <input
                  type="url"
                  required
                  value={websiteUrl}
                  onChange={(e) => setWebsiteUrl(e.target.value)}
                  placeholder="https://music.example.org/"
                  className="rounded-md border border-osap-border bg-osap-bg px-3 py-2 text-sm text-osap-ink"
                />
              </label>
            </div>
            <label className="flex flex-col gap-1 text-xs font-medium text-osap-muted">
              Licencia habitual (opcional)
              <input
                type="text"
                value={licenseNote}
                onChange={(e) => setLicenseNote(e.target.value)}
                placeholder="Ej. CC BY-SA 4.0, CC0, Dominio público…"
                className="rounded-md border border-osap-border bg-osap-bg px-3 py-2 text-sm text-osap-ink"
              />
            </label>
            <label className="flex flex-col gap-1 text-xs font-medium text-osap-muted">
              Comentarios o enlaces concretos de obras (opcional)
              <textarea
                rows={3}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Indica si hay obras específicas o un índice HTML/JSON que debamos sincronizar."
                className="rounded-md border border-osap-border bg-osap-bg px-3 py-2 text-sm text-osap-ink"
              />
            </label>
            {error && (
              <p className="rounded border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-700">
                {error}
              </p>
            )}
            {success && (
              <p className="rounded border border-emerald-300 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
                ¡Solicitud recibida! La revisaremos en breve y enlazaremos tu web como fuente primaria.
              </p>
            )}
            <button
              type="submit"
              disabled={submitting}
              className="rounded-md bg-osap-accent px-5 py-2 text-sm font-medium text-white hover:bg-osap-accent/90 disabled:opacity-60"
            >
              {submitting ? "Enviando…" : "Enviar solicitud"}
            </button>
          </form>
        )}
      </section>
    </div>
  );
}

export default ForComposersPage;
