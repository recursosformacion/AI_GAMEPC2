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
  {
    to: "/discover",
    titleKey: "nav.discover",
    hint: "Recorridos por épocas, géneros y repertorios destacados",
    icon: "discover" as const,
    accent: "bg-[#f3eef9] text-[#5b2d90] group-hover:bg-[#5b2d90] group-hover:text-white",
  },
  {
    to: "/catalog",
    titleKey: "nav.catalog",
    hint: "Explora el catálogo completo de obras y fuentes",
    icon: "catalog" as const,
    accent: "bg-[#edf6f3] text-[#0f7b6c] group-hover:bg-[#0f7b6c] group-hover:text-white",
  },
  {
    to: "/sources",
    titleKey: "nav.sources",
    hint: "IMSLP, PDMX, CPDL y repositorios conectados",
    icon: "sources" as const,
    accent: "bg-[#fbf4e4] text-[#9a6f28] group-hover:bg-[#b08d57] group-hover:text-white",
  },
  {
    to: "/studio",
    titleKey: "nav.studio",
    hint: "Búsqueda avanzada y resolución de referencias",
    icon: "studio" as const,
    accent: "bg-[#eef2ff] text-[#3730a3] group-hover:bg-[#3730a3] group-hover:text-white",
  },
] as const;

export function ExplorePage() {
  const { t } = useI18n();
  const videosHome = videosHomeUrl();
  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <section className="osap-hero-band rounded-2xl px-6 py-8 text-center shadow-md sm:px-10">
        <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-[#ffe29a]">
          Explorar el ecosistema musical
        </p>
        <h1 className="mt-2 text-3xl text-white sm:text-4xl">{t("nav.explore")}</h1>
        <p className="mx-auto mt-2.5 max-w-xl text-sm leading-relaxed text-[#f3eefc]">
          {t("explore.intro")}
        </p>
      </section>

      <div className="grid gap-4 sm:grid-cols-2">
        {AREAS.map((area) => (
          <Link
            key={area.to}
            to={area.to}
            className="group flex items-start gap-4 rounded-xl border border-osap-border bg-osap-surface p-5 shadow-card transition hover:-translate-y-0.5 hover:border-osap-accent/50"
          >
            <span className={`inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl transition ${area.accent}`}>
              <AreaIcon name={area.icon} />
            </span>
            <span className="min-w-0 flex-1">
              <span className="flex items-center justify-between text-base font-semibold text-osap-ink">
                {t(area.titleKey)}
                <span className="text-sm text-osap-accent transition group-hover:translate-x-0.5">→</span>
              </span>
              <span className="mt-1 block text-xs leading-relaxed text-osap-muted">{area.hint}</span>
            </span>
          </Link>
        ))}
      </div>

      {videosHome ? (
        <a
          href={videosHome}
          target="_blank"
          rel="noopener noreferrer"
          className="osap-chorus-band flex items-center justify-between gap-4 rounded-2xl p-5 shadow-md transition hover:opacity-95"
        >
          <span className="flex items-center gap-4">
            <span className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-white/15 text-[#a7d7c5]">
              <VideosIcon size={22} />
            </span>
            <span>
              <span className="block text-base font-semibold text-white">{t("explore.videos")}</span>
              <span className="block text-xs text-[#e8f6f0]">{t("explore.videosHint")}</span>
            </span>
          </span>
          <span className="rounded-lg bg-white/15 px-3 py-1.5 text-xs font-semibold text-white">
            Abrir →
          </span>
        </a>
      ) : null}
    </div>
  );
}
