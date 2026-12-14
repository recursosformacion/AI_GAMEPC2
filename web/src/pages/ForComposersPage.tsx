// Página pública "Para compositores, editoriales y tiendas" (/para-compositores y /for-composers):
// explica los 3 modos de colaboración (libre, escucha/vista previa protegida sin descarga, solo enlace),
// las especificaciones técnicas de archivos/enlaces, las estadísticas de alcance y el formulario de alta.

import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { apiClient } from "../api/ApiClient";
import { PageHero } from "../components/PageHero";
import { useOidcLogin } from "../components/useOidcLogin";
import { useAuth } from "../state/auth";

type EntityType = "composer" | "publisher" | "store";
type AccessMode = "free" | "listen_only" | "link_only";
type ScopeMode = "catalog" | "per_work";

const ENTITY_LABELS: Record<EntityType, string> = {
  composer: "Compositor / Arreglista",
  publisher: "Editorial musical",
  store: "Tienda de partituras",
};

const ACCESS_LABELS: Record<AccessMode, string> = {
  free: "Acceso libre (ver, escuchar y descargar)",
  listen_only: "Escucha y vista previa protegida (sin descarga del original)",
  link_only: "Solo ficha de catálogo + enlace oficial",
};

const SCOPE_LABELS: Record<ScopeMode, string> = {
  catalog: "Todo el catálogo",
  per_work: "Obra por obra",
};

export function ForComposersPage() {
  const authenticated = useAuth((s) => s.isAuthenticated());
  const { start: startLogin } = useOidcLogin();

  const [entityType, setEntityType] = useState<EntityType>("composer");
  const [composerName, setComposerName] = useState("");
  const [websiteUrl, setWebsiteUrl] = useState("");
  const [accessMode, setAccessMode] = useState<AccessMode>("free");
  const [scope, setScope] = useState<ScopeMode>("catalog");
  const [licenseNote, setLicenseNote] = useState("");
  const [externalMediaUrl, setExternalMediaUrl] = useState("");
  const [notes, setNotes] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [success, setSuccess] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!composerName.trim() || !websiteUrl.trim()) {
      setError("Indica el nombre del compositor, editorial o tienda y la URL oficial del catálogo.");
      return;
    }
    setSubmitting(true);
    setError(null);
    setSuccess(false);
    try {
      const tag =
        entityType === "store"
          ? "TIENDA DE PARTITURAS"
          : entityType === "publisher"
            ? "EDITORIAL MUSICAL"
            : "COMPOSITOR / FUENTE PRIMARIA";
      const description = [
        `[${tag}]`,
        `Nombre: ${composerName.trim()}`,
        `Perfil: ${ENTITY_LABELS[entityType]}`,
        `Modo deseado: ${ACCESS_LABELS[accessMode]}`,
        `Alcance: ${SCOPE_LABELS[scope]}`,
        licenseNote.trim() ? `Licencia / condiciones: ${licenseNote.trim()}` : null,
        externalMediaUrl.trim() ? `Audio/vídeo externo: ${externalMediaUrl.trim()}` : null,
        notes.trim() ? `Notas / obras: ${notes.trim()}` : null,
      ]
        .filter(Boolean)
        .join("\n");
      await apiClient.suggestSource({
        name: `${ENTITY_LABELS[entityType]} — ${composerName.trim()}`,
        type: entityType === "composer" ? "composer_primary" : `partner_${entityType}`,
        location: websiteUrl.trim(),
        mapping: {
          entity_type: entityType,
          composer: composerName.trim(),
          access_mode: accessMode,
          scope,
          license: licenseNote.trim() || null,
          external_media_url: externalMediaUrl.trim() || null,
          notes: notes.trim() || null,
          description,
        },
      });
      setSuccess(true);
      setComposerName("");
      setWebsiteUrl("");
      setLicenseNote("");
      setExternalMediaUrl("");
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
        eyebrow="Compositores, editoriales y tiendas de partituras"
        title="Da visibilidad a tu catálogo y decide cómo se escucha y comparte"
        subtitle="Ponemos tu web oficial como fuente primaria por delante de mirrors (CPDL, IMSLP, etc.), ofrecemos escucha y vista previa protegida sin exponer la partitura original, y te mostramos estadísticas reales de alcance."
        pills={[
          "Fuente primaria prioritaria",
          "Control global u obra por obra",
          "Escucha protegida sin descarga",
          "Estadísticas de alcance",
        ]}
      >
        <div className="flex flex-wrap gap-2 text-xs">
          <a
            href="#reclamar-ficha"
            className="rounded-full bg-white px-3.5 py-1.5 font-semibold text-osap-ink hover:bg-white/90"
          >
            Solicitar alta o vinculación ↓
          </a>
          <a
            href="#modos-colaboracion"
            className="rounded-full bg-white/15 px-3.5 py-1.5 font-medium text-white hover:bg-white/25"
          >
            Ver modos de publicación
          </a>
          <Link
            to="/composers"
            className="rounded-full bg-white/15 px-3.5 py-1.5 font-medium text-white hover:bg-white/25"
          >
            Buscar mi ficha de compositor →
          </Link>
        </div>
      </PageHero>

      {/* 3 modos de colaboración */}
      <section id="modos-colaboracion" className="space-y-4">
        <div>
          <h2 className="font-display text-2xl font-semibold text-osap-ink">
            Tres formas de participar — tú eliges las reglas
          </h2>
          <p className="mt-1 text-sm text-osap-muted">
            Puedes aplicar el mismo criterio a <strong>todo tu catálogo</strong> o configurarlo{" "}
            <strong>obra por obra</strong> según el tipo de licencia o distribución comercial.
          </p>
        </div>

        <div className="grid gap-4 md:grid-cols-3">
          <article className="flex flex-col rounded-xl border border-osap-border bg-osap-surface p-5">
            <span className="w-fit rounded-full bg-emerald-100 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-800">
              Modo 1 · Acceso libre
            </span>
            <h3 className="mt-2 font-display text-lg font-semibold text-osap-ink">
              Ver, escuchar y descargar
            </h3>
            <p className="mt-2 flex-1 text-sm text-osap-muted">
              Ideal para obras bajo <strong>Creative Commons</strong>, dominio público o difusión
              abierta. Tu web aparece siempre como fuente primaria y los músicos pueden escuchar la
              partitura en el visor, descargar los ficheros y ensayar voces en{" "}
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

          <article className="flex flex-col rounded-xl border border-osap-accent/40 bg-osap-surface p-5 shadow-sm">
            <span className="w-fit rounded-full bg-osap-accent-soft px-2.5 py-0.5 text-[11px] font-semibold text-osap-accent">
              Modo 2 · Escucha protegida
            </span>
            <h3 className="mt-2 font-display text-lg font-semibold text-osap-ink">
              Audio y vista previa sin descarga
            </h3>
            <p className="mt-2 flex-1 text-sm text-osap-muted">
              Pensado para <strong>obras protegidas, editoriales y tiendas</strong>. El visitante
              puede escuchar el audio (enlazado desde YouTube, Vimeo, SoundCloud o un MP3 generado
              y cacheado en servidor a partir de tu MusicXML privado) y ver opcionalmente 1–2
              páginas de muestra, <strong>sin poder descargar la partitura original</strong>, junto
              a un botón directo a tu página de compra.
            </p>
          </article>

          <article className="flex flex-col rounded-xl border border-osap-border bg-osap-surface p-5">
            <span className="w-fit rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-semibold text-slate-700">
              Modo 3 · Solo catálogo
            </span>
            <h3 className="mt-2 font-display text-lg font-semibold text-osap-ink">
              Ficha verificada + enlace oficial
            </h3>
            <p className="mt-2 flex-1 text-sm text-osap-muted">
              Publicamos la ficha completa de cada obra (título, orgánico, época, catálogo,
              biografía) y dirigimos todo el tráfico directamente a tu web oficial o tienda, sin
              alojar ningún fichero en nuestros servidores.
            </p>
          </article>
        </div>
      </section>

      {/* Tiendas, editoriales y estadísticas */}
      <section className="grid gap-4 md:grid-cols-2">
        <article className="rounded-xl border border-osap-border bg-osap-surface p-5">
          <p className="text-xs font-semibold uppercase tracking-wide text-osap-accent">
            Para tiendas y editoriales
          </p>
          <h2 className="mt-1 font-display text-lg font-semibold text-osap-ink">
            Tu catálogo como fuente independiente, sin conflictos de autoría
          </h2>
          <p className="mt-2 text-sm text-osap-muted">
            Las tiendas y editoriales se registran como <strong>proveedores propios</strong>, nunca
            mezcladas con la identidad del compositor. Así puedes listar tanto compositores
            exclusivos como ediciones críticas o arreglos de repertorio clásico: cada ficha
            reconoce al autor y enlaza directamente a tu edición en tu tienda.
          </p>
        </article>

        <article className="rounded-xl border border-osap-border bg-osap-surface p-5">
          <p className="text-xs font-semibold uppercase tracking-wide text-osap-accent">
            Transparencia y métricas
          </p>
          <h2 className="mt-1 font-display text-lg font-semibold text-osap-ink">
            Estadísticas reales de alcance en cada ficha
          </h2>
          <p className="mt-2 text-sm text-osap-muted">
            Cada ficha de compositor muestra de forma transparente cuántas obras tiene indexadas,
            cuántas ediciones/representaciones existen y las{" "}
            <strong>consultas y descargas registradas</strong> en los últimos 30 días y totales,
            para que puedas medir el interés real de músicos y directores por tu repertorio.
          </p>
        </article>
      </section>

      {/* Especificaciones técnicas */}
      <section className="rounded-xl border border-osap-border bg-osap-surface p-6">
        <h2 className="font-display text-xl font-semibold text-osap-ink">
          Especificaciones técnicas de archivos y enlaces
        </h2>
        <p className="mt-1 text-sm text-osap-muted">
          Para garantizar una reproducción fluida y respetar siempre tus derechos, trabajamos con
          estos formatos y límites orientativos:
        </p>

        <div className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[600px] border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-osap-border text-xs uppercase tracking-wide text-osap-muted">
                <th className="py-2 pr-4">Tipo de material</th>
                <th className="py-2 pr-4">Formatos admitidos</th>
                <th className="py-2 pr-4">Tamaño máximo</th>
                <th className="py-2">Uso y protección</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-osap-border/60 text-osap-ink">
              <tr>
                <td className="py-2.5 pr-4 font-medium">Partitura editable</td>
                <td className="py-2.5 pr-4 text-osap-muted">
                  MusicXML (<code>.mxl</code>, <code>.xml</code>), MEI, LilyPond (<code>.ly</code>),
                  ABC, MIDI
                </td>
                <td className="py-2.5 pr-4 whitespace-nowrap">10 MB</td>
                <td className="py-2.5 text-osap-muted">
                  Descarga libre (Modo 1) o conversión privada a audio MP3 cacheado sin exponer el
                  fichero original (Modo 2).
                </td>
              </tr>
              <tr>
                <td className="py-2.5 pr-4 font-medium">Partitura visual / muestra</td>
                <td className="py-2.5 pr-4 text-osap-muted">PDF</td>
                <td className="py-2.5 pr-4 whitespace-nowrap">25 MB</td>
                <td className="py-2.5 text-osap-muted">
                  Completa en Modo 1 o muestra de 1–2 páginas con enlace a compra en Modo 2.
                </td>
              </tr>
              <tr>
                <td className="py-2.5 pr-4 font-medium">Audio alojado</td>
                <td className="py-2.5 pr-4 text-osap-muted">MP3, OGG, M4A</td>
                <td className="py-2.5 pr-4 whitespace-nowrap">15 MB</td>
                <td className="py-2.5 text-osap-muted">
                  Reproducción directa en la ficha de la obra, persistente y cacheada.
                </td>
              </tr>
              <tr>
                <td className="py-2.5 pr-4 font-medium">
                  Audio / vídeo externo{" "}
                  <span className="ml-1 rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-800">
                    Recomendado
                  </span>
                </td>
                <td className="py-2.5 pr-4 text-osap-muted">
                  YouTube, Vimeo, SoundCloud, Bandcamp o URL directa de audio
                </td>
                <td className="py-2.5 pr-4 whitespace-nowrap">Sin límite</td>
                <td className="py-2.5 text-osap-muted">
                  Incrustado o enlazado desde tu propio canal; mantiene tus reproducciones y
                  suscriptores.
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <p className="mt-4 rounded-lg border border-osap-border/80 bg-osap-bg/70 px-4 py-2.5 text-xs text-osap-muted">
          <strong className="text-osap-ink">Compromiso sobre ficheros externos:</strong> nunca
          descargamos ni procesamos un fichero MusicXML o partitura alojada en tu web para generar
          audio o vistas previas sin tu autorización explícita previa.
        </p>
      </section>

      {/* Formulario de solicitud */}
      <section
        id="reclamar-ficha"
        className="rounded-xl border border-osap-border bg-osap-surface p-6"
      >
        <h2 className="font-display text-xl font-semibold text-osap-ink">
          Solicitar alta o vinculación de fuente primaria
        </h2>
        <p className="mt-1 text-sm text-osap-muted">
          Cuéntanos quién eres, cuál es tu web y cómo prefieres que tratemos tu catálogo. Revisamos
          cada solicitud personalmente antes de publicarla.
        </p>

        {!authenticated ? (
          <div className="mt-4 rounded-lg border border-osap-border bg-osap-bg/60 p-4 text-sm">
            <p className="text-osap-ink">
              Inicia sesión para enviar tu solicitud desde aquí, o escríbenos directamente a{" "}
              <a
                href="mailto:contact@openmusicrepository.com?subject=Catalog%20partnership%20%2F%20Primary%20source%20request"
                className="font-medium text-osap-accent underline"
              >
                contact@openmusicrepository.com
              </a>{" "}
              indicando tu web, el modo deseado (acceso libre, escucha protegida o solo enlace) y
              si aplica a todo tu catálogo u obra por obra.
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
            <div className="grid gap-4 sm:grid-cols-3">
              <label className="flex flex-col gap-1 text-xs font-medium text-osap-muted">
                Perfil *
                <select
                  value={entityType}
                  onChange={(e) => setEntityType(e.target.value as EntityType)}
                  className="rounded-md border border-osap-border bg-osap-bg px-3 py-2 text-sm text-osap-ink"
                >
                  <option value="composer">Compositor / Arreglista</option>
                  <option value="publisher">Editorial musical</option>
                  <option value="store">Tienda de partituras</option>
                </select>
              </label>

              <label className="flex flex-col gap-1 text-xs font-medium text-osap-muted">
                Modo de colaboración deseado *
                <select
                  value={accessMode}
                  onChange={(e) => setAccessMode(e.target.value as AccessMode)}
                  className="rounded-md border border-osap-border bg-osap-bg px-3 py-2 text-sm text-osap-ink"
                >
                  <option value="free">Acceso libre (ver, escuchar y descargar)</option>
                  <option value="listen_only">Escucha y vista previa protegida (sin descarga)</option>
                  <option value="link_only">Solo ficha de catálogo + enlace oficial</option>
                </select>
              </label>

              <label className="flex flex-col gap-1 text-xs font-medium text-osap-muted">
                Alcance *
                <select
                  value={scope}
                  onChange={(e) => setScope(e.target.value as ScopeMode)}
                  className="rounded-md border border-osap-border bg-osap-bg px-3 py-2 text-sm text-osap-ink"
                >
                  <option value="catalog">Todo el catálogo</option>
                  <option value="per_work">Obra por obra (lo detallaré)</option>
                </select>
              </label>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <label className="flex flex-col gap-1 text-xs font-medium text-osap-muted">
                Nombre del compositor, editorial o tienda *
                <input
                  type="text"
                  required
                  value={composerName}
                  onChange={(e) => setComposerName(e.target.value)}
                  placeholder="Ej. Christoph Dalitz / Ediciones Musicales X"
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

            <div className="grid gap-4 sm:grid-cols-2">
              <label className="flex flex-col gap-1 text-xs font-medium text-osap-muted">
                Licencia habitual o condiciones (opcional)
                <input
                  type="text"
                  value={licenseNote}
                  onChange={(e) => setLicenseNote(e.target.value)}
                  placeholder="Ej. CC BY-SA 4.0, Copyright con escucha previa, Venta online…"
                  className="rounded-md border border-osap-border bg-osap-bg px-3 py-2 text-sm text-osap-ink"
                />
              </label>
              <label className="flex flex-col gap-1 text-xs font-medium text-osap-muted">
                Canal o enlace de audio/vídeo externo (opcional)
                <input
                  type="url"
                  value={externalMediaUrl}
                  onChange={(e) => setExternalMediaUrl(e.target.value)}
                  placeholder="https://youtube.com/@tu-canal o SoundCloud"
                  className="rounded-md border border-osap-border bg-osap-bg px-3 py-2 text-sm text-osap-ink"
                />
              </label>
            </div>

            <label className="flex flex-col gap-1 text-xs font-medium text-osap-muted">
              Comentarios, lista de obras o autorización para procesar MusicXML (opcional)
              <textarea
                rows={3}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Indica si hay obras específicas, si prefieres configuración obra por obra, o si tienes un índice HTML/JSON para sincronizar."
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
                ¡Solicitud recibida! La revisaremos en breve y nos pondremos en contacto contigo
                para activar tu catálogo según el modo indicado.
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
