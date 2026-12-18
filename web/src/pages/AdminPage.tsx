import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { apiClient, type AdminLiveMetrics } from "../api/ApiClient";
import { ApiError } from "../api/errors";
import type { AdminOverview, VotesOverview } from "../api/types";
import { useI18n } from "../i18n/I18n";
import { useAuth } from "../state/auth";
import { useCatalogStats } from "../state/catalogStats";

function formatNumber(n: number | undefined | null): string {
  return (n ?? 0).toLocaleString("es-ES");
}

function formatBytes(bytes: number | undefined | null): string {
  const value = bytes ?? 0;
  if (value <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let idx = 0;
  let size = value;
  while (size >= 1024 && idx < units.length - 1) {
    size /= 1024;
    idx += 1;
  }
  return `${size.toLocaleString("es-ES", { maximumFractionDigits: idx >= 2 ? 2 : 0 })} ${units[idx]}`;
}

function rankLabel(id: string): string {
  return id.length > 24 ? `${id.slice(0, 12)}…` : id;
}

export function AdminPage() {
  const { t } = useI18n();
  const isAdmin = useAuth((s) => s.isAdmin());
  const catalogStats = useCatalogStats((s) => s.data);
  const loadCatalogStats = useCatalogStats((s) => s.load);

  const [adminOverview, setAdminOverview] = useState<AdminOverview | null>(null);
  const [liveMetrics, setLiveMetrics] = useState<AdminLiveMetrics | null>(null);
  const [votesOverview, setVotesOverview] = useState<VotesOverview | null>(null);
  const [pendingContributions, setPendingContributions] = useState<number | null>(null);
  const [pendingCorrections, setPendingCorrections] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isAdmin) {
      setAdminOverview(null);
      setLiveMetrics(null);
      setVotesOverview(null);
      setPendingContributions(null);
      setPendingCorrections(null);
      return;
    }
    void loadCatalogStats();

    apiClient
      .getAdminOverview()
      .then(setAdminOverview)
      .catch((e) => setError(e instanceof ApiError ? e.message : t("admin.error")));

    apiClient
      .getAdminLiveMetrics()
      .then(setLiveMetrics)
      .catch(() => setLiveMetrics(null));

    apiClient
      .getVotesOverview()
      .then(setVotesOverview)
      .catch(() => setVotesOverview(null));

    apiClient
      .listAdminContributions("submitted", 1, 0)
      .then((res) => setPendingContributions(res.total ?? res.items.length))
      .catch(() => setPendingContributions(null));

    apiClient
      .listCorrections()
      .then((items) => {
        const open = items.filter((item) => {
          const st = String(item.status ?? "").toLowerCase();
          return st === "pending" || st === "open" || st === "new";
        });
        setPendingCorrections(open.length);
      })
      .catch(() => setPendingCorrections(null));
  }, [isAdmin, loadCatalogStats, t]);

  if (!isAdmin) {
    return <p className="text-sm text-osap-muted">{t("admin.accessDenied")}</p>;
  }

  const composers = adminOverview?.composers ?? {};
  const totalComposers = composers.total ?? 0;
  const reviewedComposers = composers.reviewed ?? 0;
  const correctComposers = composers.correct ?? 0;
  const incorrectComposers = composers.incorrect ?? 0;
  const notReviewedComposers = composers.not_reviewed ?? 0;
  const reviewedPct =
    totalComposers > 0 ? Math.min(100, Math.round((reviewedComposers / totalComposers) * 100)) : 0;

  const suggestionsPending = adminOverview?.source_suggestions?.pending ?? 0;
  const suggestionsApproved = adminOverview?.source_suggestions?.approved ?? 0;
  const suggestionsRejected = adminOverview?.source_suggestions?.cancelled ?? 0;

  const worksTotal = liveMetrics?.works_total || catalogStats?.works_indexed || 0;
  const attributedCount =
    (liveMetrics?.works_with_composer ?? 0) + (liveMetrics?.works_anonymous_traditional ?? 0);
  const attributionPct =
    liveMetrics && liveMetrics.works_total > 0
      ? ((attributedCount / liveMetrics.works_total) * 100).toFixed(1)
      : null;

  const updatedLabel = catalogStats?.updated_at
    ? new Date(catalogStats.updated_at).toLocaleString("es-ES", {
        dateStyle: "short",
        timeStyle: "short",
      })
    : null;

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <h1 className="font-display text-2xl font-semibold text-osap-ink">{t("admin.title")}</h1>
          <p className="text-xs text-osap-muted">
            Tracción real, estado vivo del catálogo y bandejas pendientes de revisión.
          </p>
        </div>
        {updatedLabel ? (
          <span className="text-xs text-osap-muted">Índice actualizado: {updatedLabel}</span>
        ) : null}
      </header>

      {error ? (
        <p className="rounded border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-700">
          {error}
        </p>
      ) : null}

      {/* 1. Actividad y tracción real */}
      <section aria-label="Actividad y tracción" className="space-y-2">
        <h2 className="text-xs font-semibold uppercase tracking-wide text-osap-muted">
          Actividad y tracción
        </h2>
        <div className="grid gap-3 sm:grid-cols-3">
          <div className="rounded-lg border border-osap-border bg-osap-surface p-4">
            <p className="text-xs text-osap-muted">Descargas (últimos 7 días)</p>
            <p className="mt-1 text-2xl font-bold text-osap-accent">
              {liveMetrics ? formatNumber(liveMetrics.downloads_7d) : "—"}
            </p>
            <Link
              to="/admin/quota"
              className="mt-0.5 inline-block text-[11px] text-osap-muted hover:text-osap-accent hover:underline"
            >
              Ver detalle por día y proveedor →
            </Link>
          </div>

          <div className="rounded-lg border border-osap-border bg-osap-surface p-4">
            <p className="text-xs text-osap-muted">Descargas (últimos 30 días)</p>
            <p className="mt-1 text-2xl font-bold text-osap-ink">
              {liveMetrics ? formatNumber(liveMetrics.downloads_30d) : "—"}
            </p>
            {liveMetrics ? (
              <p className="mt-0.5 text-[11px] text-osap-muted">
                {formatNumber(liveMetrics.downloads_total)} descargas acumuladas
              </p>
            ) : null}
          </div>

          <div className="rounded-lg border border-osap-border bg-osap-surface p-4">
            <p className="text-xs text-osap-muted">Consultas de obras</p>
            <p className="mt-1 text-2xl font-bold text-osap-ink">
              {liveMetrics ? formatNumber(liveMetrics.consults_total) : "—"}
            </p>
            {liveMetrics ? (
              <p className="mt-0.5 text-[11px] text-osap-muted">
                {formatNumber(liveMetrics.consults_30d)} en los últimos 30 días
              </p>
            ) : null}
          </div>
        </div>
      </section>

      {/* 2. Catálogo vivo y almacenamiento real */}
      <section aria-label="Estado del catálogo" className="space-y-2">
        <h2 className="text-xs font-semibold uppercase tracking-wide text-osap-muted">
          Catálogo vivo y almacenamiento
        </h2>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-lg border border-osap-border bg-osap-surface p-4">
            <p className="text-xs text-osap-muted">Obras indexadas</p>
            <p className="mt-1 text-2xl font-bold text-osap-ink">
              {worksTotal > 0 ? formatNumber(worksTotal) : "—"}
            </p>
            {attributionPct !== null ? (
              <p className="mt-0.5 text-[11px] text-osap-muted">
                {attributionPct}% atribuido ({formatNumber(liveMetrics?.works_anonymous_traditional)} anón./trad.) ·{" "}
                {formatNumber(liveMetrics?.works_without_composer)} pendientes
              </p>
            ) : null}
          </div>

          <div className="rounded-lg border border-osap-border bg-osap-surface p-4">
            <p className="text-xs text-osap-muted">Representaciones</p>
            <p className="mt-1 text-2xl font-bold text-osap-ink">
              {catalogStats ? formatNumber(catalogStats.representations_total) : "—"}
            </p>
            <Link
              to="/admin/providers"
              className="mt-0.5 inline-block text-[11px] text-osap-accent hover:underline"
            >
              {liveMetrics?.providers_count
                ? `${formatNumber(liveMetrics.providers_count)} proveedores →`
                : "Ver proveedores →"}
            </Link>
          </div>

          <div className="rounded-lg border border-osap-border bg-osap-surface p-4">
            <p className="text-xs text-osap-muted">Compositores visibles</p>
            <p className="mt-1 text-2xl font-bold text-osap-ink">
              {catalogStats ? formatNumber(catalogStats.composers_visible) : "—"}
            </p>
            {catalogStats?.composers_with_works ? (
              <p className="mt-0.5 text-[11px] text-osap-muted">
                {formatNumber(catalogStats.composers_with_works)} con obras indexadas
              </p>
            ) : null}
          </div>

          <div className="rounded-lg border border-osap-border bg-osap-surface p-4">
            <p className="text-xs text-osap-muted">Partituras en R2 / Storage</p>
            <p className="mt-1 text-2xl font-bold text-osap-ink">
              {liveMetrics ? formatNumber(liveMetrics.storage_files) : "—"}
            </p>
            {liveMetrics ? (
              <p className="mt-0.5 text-[11px] text-osap-muted">
                {formatBytes(liveMetrics.storage_bytes)} reales en almacén
              </p>
            ) : null}
          </div>
        </div>
      </section>

      {/* 3. Bandejas que requieren atención */}
      <section aria-label="Bandejas pendientes" className="space-y-2">
        <h2 className="text-xs font-semibold uppercase tracking-wide text-osap-muted">
          Requiere atención
        </h2>
        <div className="grid gap-3 md:grid-cols-3">
          <Link
            to="/admin/source-suggestions"
            className="flex items-start justify-between rounded-lg border border-osap-border bg-osap-surface p-4 transition hover:border-osap-accent"
          >
            <div>
              <p className="text-sm font-semibold text-osap-ink">
                Fuentes, compositores y tiendas
              </p>
              <p className="mt-1 text-xs text-osap-muted">
                {formatNumber(suggestionsApproved)} aprobadas · {formatNumber(suggestionsRejected)} descartadas
              </p>
            </div>
            <span
              className={`rounded-full px-2.5 py-0.5 text-sm font-bold ${
                suggestionsPending > 0
                  ? "bg-amber-100 text-amber-800"
                  : "bg-emerald-100 text-emerald-800"
              }`}
            >
              {formatNumber(suggestionsPending)}
            </span>
          </Link>

          <Link
            to="/admin/contributions"
            className="flex items-start justify-between rounded-lg border border-osap-border bg-osap-surface p-4 transition hover:border-osap-accent"
          >
            <div>
              <p className="text-sm font-semibold text-osap-ink">Aportaciones enviadas</p>
              <p className="mt-1 text-xs text-osap-muted">
                Partituras y recursos pendientes de validación
              </p>
            </div>
            <span
              className={`rounded-full px-2.5 py-0.5 text-sm font-bold ${
                (pendingContributions ?? 0) > 0
                  ? "bg-amber-100 text-amber-800"
                  : "bg-emerald-100 text-emerald-800"
              }`}
            >
              {pendingContributions !== null ? formatNumber(pendingContributions) : "—"}
            </span>
          </Link>

          <Link
            to="/admin/corrections"
            className="flex items-start justify-between rounded-lg border border-osap-border bg-osap-surface p-4 transition hover:border-osap-accent"
          >
            <div>
              <p className="text-sm font-semibold text-osap-ink">Solicitudes de corrección</p>
              <p className="mt-1 text-xs text-osap-muted">
                Incidencias de obras, compositores y contacto
              </p>
            </div>
            <span
              className={`rounded-full px-2.5 py-0.5 text-sm font-bold ${
                (pendingCorrections ?? 0) > 0
                  ? "bg-amber-100 text-amber-800"
                  : "bg-emerald-100 text-emerald-800"
              }`}
            >
              {pendingCorrections !== null ? formatNumber(pendingCorrections) : "—"}
            </span>
          </Link>
        </div>
      </section>

      {/* 4. Revisión de compositores */}
      {adminOverview !== null && (
        <section className="rounded-lg border border-osap-border bg-osap-surface p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-osap-ink">{t("admin.composersReview")}</h2>
              <p className="text-xs text-osap-muted">
                {reviewedPct}% revisados ({formatNumber(reviewedComposers)} de{" "}
                {formatNumber(totalComposers)})
              </p>
            </div>
            <div className="flex flex-wrap gap-2 text-xs">
              <Link
                to="/admin/composers?review=not_reviewed"
                className="rounded border border-osap-accent px-2.5 py-1 font-medium text-osap-accent hover:bg-osap-accent-soft"
              >
                Revisar pendientes ({formatNumber(notReviewedComposers)}) →
              </Link>
              {incorrectComposers > 0 ? (
                <Link
                  to="/admin/composers?review=incorrect"
                  className="rounded border border-red-300 px-2.5 py-1 font-medium text-red-700 hover:bg-red-50"
                >
                  Incorrectos ({formatNumber(incorrectComposers)})
                </Link>
              ) : null}
            </div>
          </div>

          <div className="mt-3 h-2 w-full overflow-hidden rounded-full bg-osap-bg">
            <div
              className="h-full rounded-full bg-osap-accent transition-all"
              style={{ width: `${reviewedPct}%` }}
            />
          </div>

          <div className="mt-3 grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
            <div>
              <p className="text-xs text-osap-muted">{t("composers.reviewCorrect")}</p>
              <p className="text-lg font-bold text-emerald-700">{formatNumber(correctComposers)}</p>
            </div>
            <div>
              <p className="text-xs text-osap-muted">{t("composers.reviewIncorrect")}</p>
              <p className="text-lg font-bold text-red-700">{formatNumber(incorrectComposers)}</p>
            </div>
            <div>
              <p className="text-xs text-osap-muted">{t("composers.reviewReviewed")}</p>
              <p className="text-lg font-bold text-osap-ink">{formatNumber(reviewedComposers)}</p>
            </div>
            <div>
              <p className="text-xs text-osap-muted">{t("composers.reviewNotReviewed")}</p>
              <p className="text-lg font-bold text-osap-muted">
                {formatNumber(notReviewedComposers)}
              </p>
            </div>
          </div>
        </section>
      )}

      {/* 5. Accesos rápidos */}
      <section aria-label="Accesos rápidos" className="space-y-2">
        <h2 className="text-xs font-semibold uppercase tracking-wide text-osap-muted">
          Accesos rápidos
        </h2>
        <div className="flex flex-wrap gap-2 text-xs">
          <Link
            to="/admin/entities"
            className="rounded-md border border-osap-border bg-osap-surface px-3 py-1.5 font-medium text-osap-ink hover:border-osap-accent hover:text-osap-accent"
          >
            Mantenimiento de tablas
          </Link>
          <Link
            to="/admin/providers"
            className="rounded-md border border-osap-border bg-osap-surface px-3 py-1.5 font-medium text-osap-ink hover:border-osap-accent hover:text-osap-accent"
          >
            Proveedores
          </Link>
          <Link
            to="/admin/quota"
            className="rounded-md border border-osap-border bg-osap-surface px-3 py-1.5 font-medium text-osap-ink hover:border-osap-accent hover:text-osap-accent"
          >
            Cuotas y descargas
          </Link>
          <Link
            to="/admin/funnel"
            className="rounded-md border border-osap-border bg-osap-surface px-3 py-1.5 font-medium text-osap-ink hover:border-osap-accent hover:text-osap-accent"
          >
            Funnel y conversión
          </Link>
          <a
            href="https://blog.openmusicrepository.com/admin"
            target="_blank"
            rel="noreferrer"
            className="rounded-md border border-osap-border bg-osap-surface px-3 py-1.5 font-medium text-osap-ink hover:border-osap-accent hover:text-osap-accent"
          >
            Admin Blog ↗
          </a>
        </div>
      </section>

      {/* 6. Valoraciones de la comunidad (solo si existen votos) */}
      {votesOverview && votesOverview.total_votes > 0 ? (
        <details className="rounded-lg border border-osap-border bg-osap-surface p-4 text-sm">
          <summary className="cursor-pointer font-semibold text-osap-ink">
            Valoraciones de la comunidad ({formatNumber(votesOverview.total_votes)} votos)
          </summary>
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <div>
              <h3 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-osap-muted">
                {t("admin.topWorks")}
              </h3>
              <ul className="space-y-1 text-xs">
                {votesOverview.top_works.map((w) => (
                  <li key={w.work_id} className="flex justify-between gap-2">
                    <Link
                      to={`/obras/${encodeURIComponent(w.work_id)}`}
                      className="truncate text-osap-accent hover:underline"
                    >
                      {rankLabel(w.work_id)}
                    </Link>
                    <span className="shrink-0 text-osap-muted">
                      {w.rating !== null ? `★ ${w.rating.toFixed(2)}` : "—"} · {w.vote_count}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
            <div>
              <h3 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-osap-muted">
                {t("admin.topComposers")}
              </h3>
              <ul className="space-y-1 text-xs">
                {votesOverview.top_composers.map((c) => (
                  <li key={c.person_id} className="flex justify-between gap-2">
                    <Link
                      to={`/composers/${encodeURIComponent(c.person_id)}`}
                      className="truncate text-osap-accent hover:underline"
                    >
                      {rankLabel(c.person_id)}
                    </Link>
                    <span className="shrink-0 text-osap-muted">
                      {c.rating !== null ? `★ ${c.rating.toFixed(2)}` : "—"} · {c.vote_count}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </details>
      ) : null}
    </div>
  );
}
