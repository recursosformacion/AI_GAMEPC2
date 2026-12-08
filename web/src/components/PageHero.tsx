import type { ReactNode } from "react";

interface PageHeroProps {
  eyebrow: string;
  title: string;
  subtitle: string;
  pills?: readonly string[];
  children?: ReactNode;
}

/** Cabecera editorial reutilizable para las páginas de catálogo y clasificación. */
export function PageHero({ eyebrow, title, subtitle, pills, children }: PageHeroProps) {
  return (
    <section className="osap-hero-band relative overflow-hidden rounded-2xl px-6 py-7 shadow-md sm:px-8 sm:py-8">
      <svg
        aria-hidden="true"
        viewBox="0 0 900 180"
        className="pointer-events-none absolute inset-0 h-full w-full"
        preserveAspectRatio="xMidYMid slice"
      >
        <g stroke="#f0cc7c" strokeWidth="1.1" fill="none" opacity="0.14">
          <path d="M0 58 Q 225 40, 450 60 T 900 54" />
          <path d="M0 74 Q 225 56, 450 76 T 900 70" />
          <path d="M0 90 Q 225 72, 450 92 T 900 86" />
          <path d="M0 106 Q 225 88, 450 108 T 900 102" />
          <path d="M0 122 Q 225 104, 450 124 T 900 118" />
        </g>
        <g transform="translate(805, 8)" stroke="#f3d488" fill="none" opacity="0.2" strokeLinecap="round" strokeLinejoin="round">
          <path
            strokeWidth="3.2"
            d="M44 148 C34 162, 16 156, 18 140 C20 128, 38 130, 36 140 C35 146, 28 145, 28 140"
          />
          <path
            strokeWidth="3.4"
            d="M44 148 L58 30 C60 14, 48 8, 40 16 C32 26, 36 50, 56 64 C76 78, 82 102, 68 120 C56 136, 28 134, 20 116 C12 98, 22 76, 44 70 C62 66, 74 78, 70 94 C66 106, 52 110, 44 102 C38 94, 42 82, 52 82"
          />
        </g>
      </svg>

      <div className="relative z-10 max-w-3xl">
        <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-[#ffe29a]">
          {eyebrow}
        </p>
        <h1 className="mt-1.5 text-3xl leading-tight text-white sm:text-4xl">{title}</h1>
        <p className="mt-2 max-w-2xl text-sm leading-relaxed text-[#f3eefc]">{subtitle}</p>
        {pills && pills.length > 0 ? (
          <div className="mt-4 flex flex-wrap gap-2">
            {pills.map((pill) => (
              <span
                key={pill}
                className="rounded-full border border-[#ffe29a]/40 bg-black/25 px-3 py-1 text-xs text-white"
              >
                {pill}
              </span>
            ))}
          </div>
        ) : null}
        {children ? <div className="mt-4">{children}</div> : null}
      </div>
    </section>
  );
}
