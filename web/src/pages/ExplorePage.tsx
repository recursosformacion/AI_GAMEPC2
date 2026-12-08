// "Explorar" — contenedor público del área musical:
// Discover (temático) · Catálogo · Fuentes · Studio (búsqueda avanzada).

import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { useI18n } from "../i18n/I18n";
import { VideosIcon } from "../components/VideosLink";
import { videosHomeUrl } from "../lib/videos";

function AreaIcon({ name }: { name: "discover" | "catalog" | "sources" | "studio" }): ReactNode {
  const props = {
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.75,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    className: "h-5 w-5",
  };
  if (name === "discover") {
    return (
      <svg {...props}>
        <circle cx="12" cy="12" r="9" />
        <polygon points="15.5 8.5 13.5 13.5 8.5 15.5 10.5 10.5 15.5 8.5" />
      </svg>
    );
  }
  if (name === "catalog") {
    return (
      <svg {...props}>
        <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" />
        <path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z" />
      </svg>
    );
  }
  if (name === "sources") {
    return (
      <svg {...props}>
        <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z" />
      </svg>
    );
  }
  return (
    <svg {...props}>
      <circle cx="11" cy="11" r="7" />
      <path d="m20 20-3.5-3.5" />
    </svg>
  );
}

const AREAS = [
  { to: "/discover", titleKey: "nav.discover", icon: "discover" as const },
  { to: "/catalog", titleKey: "nav.catalog", icon: "catalog" as const },
  { to: "/sources", titleKey: "nav.sources", icon: "sources" as const },
  { to: "/studio", titleKey: "nav.studio", icon: "studio" as const },
] as const;

export function ExplorePage() {
  const { t } = useI18n();
  const videosHome = videosHomeUrl();
  return (
    <div className="mx-auto max-w-3xl space-y-6 py-4">
      <div className="text-center">
        <h1 className="text-3xl text-osap-ink">{t("nav.explore")}</h1>
        <p className="mx-auto mt-2 max-w-xl text-sm leading-relaxed text-osap-muted">
          {t("explore.intro")}
        </p>
      </div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {AREAS.map((area) => (
          <Link
            key={area.to}
            to={area.to}
            className="group flex flex-col items-center rounded-xl border border-osap-border bg-osap-surface p-5 text-center shadow-card transition hover:-translate-y-0.5 hover:border-osap-accent/50"
          >
            <span className="inline-flex h-10 w-10 items-center justify-center rounded-lg bg-osap-accent-soft text-osap-accent transition group-hover:bg-osap-accent group-hover:text-white">
              <AreaIcon name={area.icon} />
            </span>
            <span className="mt-3 text-sm font-semibold text-osap-ink">{t(area.titleKey)}</span>
          </Link>
        ))}
      </div>
      {videosHome ? (
        <a
          href={videosHome}
          target="_blank"
          rel="noopener noreferrer"
          className="flex items-center justify-between gap-4 rounded-xl border border-osap-border bg-osap-surface p-4 shadow-card transition hover:border-osap-accent/50"
        >
          <span className="flex items-center gap-3">
            <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-osap-accent-soft text-osap-accent">
              <VideosIcon size={20} />
            </span>
            <span>
              <span className="block text-sm font-semibold text-osap-ink">{t("explore.videos")}</span>
              <span className="block text-xs text-osap-muted">{t("explore.videosHint")}</span>
            </span>
          </span>
          <span className="text-sm font-medium text-osap-accent">→</span>
        </a>
      ) : null}
    </div>
  );
}
