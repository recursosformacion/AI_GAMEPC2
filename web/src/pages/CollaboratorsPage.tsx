// Página pública "Colaboradores".
//
// 1) Reconocimiento real: lista pública (GET /api/v1/public/collaborators?project=omr),
//    una entrada por persona con sus badges. El backend ya agrupa y ordena: aquí no se
//    reordena ni se muestra granted_at.
// 2) Contenido informativo existente: formas de colaborar, significado de los
//    reconocimientos y nota de consentimiento.
//
// La SPA no conoce user_id ni habla con auth/support: solo con osap-api.

import { useEffect } from "react";
import { Link } from "react-router-dom";
import type { TKey } from "../i18n/translations";
import { Button } from "../components/Button";
import { Envelope } from "../components/Envelope";
import { useI18n } from "../i18n/I18n";
import { useCollaborators } from "../state/collaborators";

// Alta de usuario: pantalla dedicada de osap-auth (misma que el flujo real del ecosistema).
const AUTH_REGISTER_URL = "https://auth.openmusicrepository.com/auth/register";

const WAYS = [
  {
    icon: "💚",
    titleKey: "collaborators.supportTitle",
    subKey: "collaborators.supportSub",
    ctaKey: "collaborators.supportCta",
    to: "/support",
    external: false,
  },
  {
    icon: "🤝",
    titleKey: "collaborators.contributeTitle",
    subKey: "collaborators.contributeSub",
    ctaKey: "collaborators.createAccountCta",
    to: AUTH_REGISTER_URL,
    external: true,
  },
  {
    icon: "📣",
    titleKey: "collaborators.shareTitle",
    subKey: "collaborators.shareSub",
    ctaKey: "collaborators.createAccountCta",
    to: AUTH_REGISTER_URL,
    external: true,
  },
  {
    icon: "🎼",
    titleKey: "collaborators.contentTitle",
    subKey: "collaborators.contentSub",
    ctaKey: "collaborators.createAccountCta",
    to: AUTH_REGISTER_URL,
    external: true,
  },
] as const;

const RECOGNITIONS = [
  { icon: "❤️", labelKey: "collaborators.recSupporter" },
  { icon: "🎼", labelKey: "collaborators.recContributor" },
  { icon: "📣", labelKey: "collaborators.recVoice" },
  { icon: "🏛️", labelKey: "collaborators.recFounder" },
] as const;

// Badges cortos por tipo de reconocimiento (los textos largos viven en la leyenda inferior).
const BADGES: Record<string, { icon: string; labelKey: TKey }> = {
  supporter: { icon: "❤️", labelKey: "collaborators.badgeSupporter" },
  contributor: { icon: "🎼", labelKey: "collaborators.badgeContributor" },
  voice: { icon: "📣", labelKey: "collaborators.badgeVoice" },
  founder: { icon: "🏛️", labelKey: "collaborators.badgeFounder" },
};

function Badge({ type }: { type: string }) {
  const { t } = useI18n();
  const meta = BADGES[type.toLowerCase()];
  if (!meta) {
    return null;
  }
  const label = t(meta.labelKey);
  return (
    <span
      title={label}
      className="inline-flex h-6 w-6 items-center justify-center rounded-full border border-osap-border/70 bg-osap-bg text-sm leading-none"
    >
      <span aria-hidden="true">{meta.icon}</span>
      <span className="sr-only">{label}</span>
    </span>
  );
}

export function CollaboratorsPage() {
  const { t } = useI18n();
  const { data, loading, error, list } = useCollaborators();
  useEffect(() => {
    void list("omr");
  }, [list]);

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div className="text-center">
        <h1 className="text-2xl font-semibold">{t("collaborators.title")}</h1>
        <p className="mx-auto mt-2 max-w-2xl text-sm text-osap-muted">{t("collaborators.idea")}</p>
      </div>

      <div className="grid items-start gap-6 lg:grid-cols-12">
        {/* Columna izquierda: lista compacta de colaboradores (icono delante + nick) */}
        <section className="lg:col-span-7">
          <h2 className="text-lg font-semibold">{t("collaborators.listTitle")}</h2>
          <div className="mt-3">
            <Envelope
              loading={loading}
              error={error}
              data={data}
              emptyMessage={t("collaborators.empty")}
            >
              {(people) => (
                <ul className="grid gap-2 sm:grid-cols-2">
                  {people.map((person, index) => (
                    <li
                      key={`${person.nickname}-${index}`}
                      className="flex items-center gap-2 rounded-lg border border-osap-border bg-osap-surface px-3 py-2 shadow-xs"
                    >
                      <span className="flex shrink-0 items-center gap-1">
                        {person.recognitions.map((rec) => (
                          <Badge key={`${person.nickname}-${rec.type}`} type={rec.type} />
                        ))}
                      </span>
                      <span className="min-w-0 truncate text-sm font-semibold text-osap-ink">
                        {person.nickname}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </Envelope>
          </div>
        </section>

        {/* Columna derecha vertical (sticky): leyenda de iconos + formas de colaborar con enlaces */}
        <aside className="space-y-4 lg:sticky lg:top-20 lg:col-span-5">
          <section className="rounded-xl border border-osap-border bg-osap-surface p-4">
            <h2 className="text-base font-semibold">{t("collaborators.recognitionsTitle")}</h2>
            <ul className="mt-3 space-y-2 text-sm">
              {RECOGNITIONS.map((rec) => (
                <li key={rec.labelKey} className="flex items-start gap-2">
                  <span className="mt-0.5 shrink-0 text-base leading-none" aria-hidden="true">
                    {rec.icon}
                  </span>
                  <span>{t(rec.labelKey)}</span>
                </li>
              ))}
            </ul>
            <p className="mt-3 border-t border-osap-border/70 pt-3 text-xs text-osap-muted">
              {t("collaborators.consent")}
            </p>
          </section>

          <section className="rounded-xl border border-osap-border bg-osap-surface p-4">
            <h2 className="text-base font-semibold">{t("collaborators.joinTitle")}</h2>
            <div className="mt-3 divide-y divide-osap-border/70">
              {WAYS.map((way) => (
                <div key={way.titleKey} className="py-3 first:pt-0 last:pb-0">
                  <div className="flex items-center gap-2">
                    <span className="text-lg leading-none" aria-hidden="true">{way.icon}</span>
                    <h3 className="text-sm font-semibold">{t(way.titleKey)}</h3>
                  </div>
                  <p className="mt-1 text-xs text-osap-muted">{t(way.subKey)}</p>
                  {"ctaKey" in way && way.to ? (
                    <div className="mt-2">
                      {way.external ? (
                        <a href={way.to}>
                          <Button>{t(way.ctaKey)}</Button>
                        </a>
                      ) : (
                        <Link to={way.to}>
                          <Button>{t(way.ctaKey)}</Button>
                        </Link>
                      )}
                    </div>
                  ) : null}
                </div>
              ))}
            </div>
          </section>
        </aside>
      </div>
    </div>
  );
}
