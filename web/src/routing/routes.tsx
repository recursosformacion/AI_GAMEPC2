import { lazy, Suspense, useEffect, useRef } from "react";
import { Navigate, Route, Routes, useLocation, useParams } from "react-router-dom";
import { Layout } from "../layouts/Layout";
import { AdminLayout } from "../layouts/AdminLayout";
import { HomePage } from "../pages/HomePage";

// Beacon ligero sin cookies para estadísticas locales de visitas en app.
function useVisitTracker(): void {
  const location = useLocation();
  const lastTrackedRef = useRef<string>("");

  useEffect(() => {
    const path = location.pathname || "/";
    if (path.startsWith("/admin") || path.startsWith("/oidc")) return;
    if (lastTrackedRef.current === path) return;
    lastTrackedRef.current = path;

    const payload = JSON.stringify({
      site: "app",
      path,
      referrer: document.referrer || "",
      lang: navigator.language || "",
      screen_w: window.screen?.width ?? window.innerWidth,
    });
    const url = "/api/v1/analytics/visit";
    try {
      if (typeof navigator.sendBeacon === "function") {
        navigator.sendBeacon(url, new Blob([payload], { type: "text/plain" }));
      } else {
        void fetch(url, {
          method: "POST",
          body: payload,
          headers: { "Content-Type": "text/plain" },
          keepalive: true,
        }).catch(() => {});
      }
    } catch {
      // Silencioso: nunca interrumpe la navegación
    }
  }, [location.pathname]);
}

// Alias explícito de la app (`/app/...`): las URLs públicas de entidad (`/obras/...`,
// `/composers/...`) las sirve el SSR en carga directa; desde la ficha SSR, «Ver en la app»
// entra por aquí y se navega en cliente a la ruta de la SPA (sin volver a pedir al servidor).
function AppAlias({ base }: { base: "composers" | "obras" }) {
  const { id } = useParams<{ id: string }>();
  return <Navigate to={`/${base}/${encodeURIComponent(id ?? "")}`} replace />;
}


// Las páginas se cargan por chunk (code-splitting): reduce el bundle inicial y mejora LCP/INP.
// La portada (HomePage) y los layouts van eager (primer render).
const AboutPage = lazy(() => import("../pages/AboutPage").then((m) => ({ default: m.AboutPage })));
const ActivityPage = lazy(() => import("../pages/ActivityPage").then((m) => ({ default: m.ActivityPage })));
const AccountPage = lazy(() => import("../pages/AccountPage").then((m) => ({ default: m.AccountPage })));
const NewsPage = lazy(() => import("../pages/NewsPage").then((m) => ({ default: m.NewsPage })));
const NotificationsPage = lazy(() => import("../pages/NotificationsPage").then((m) => ({ default: m.NotificationsPage })));
const AdminAmigosGroupsPage = lazy(() => import("../pages/AdminAmigosGroupsPage").then((m) => ({ default: m.AdminAmigosGroupsPage })));
const AdminTaxonomyPage = lazy(() => import("../pages/AdminTaxonomyPage").then((m) => ({ default: m.AdminTaxonomyPage })));
const AdminAmigosGroupNewPage = lazy(() => import("../pages/AdminAmigosGroupNewPage").then((m) => ({ default: m.AdminAmigosGroupNewPage })));
const AdminAmigosGroupPage = lazy(() => import("../pages/AdminAmigosGroupPage").then((m) => ({ default: m.AdminAmigosGroupPage })));
const AdminAmigosEventsPage = lazy(() => import("../pages/AdminAmigosEventsPage").then((m) => ({ default: m.AdminAmigosEventsPage })));
const AdminAmigosBlogPage = lazy(() => import("../pages/AdminAmigosBlogPage").then((m) => ({ default: m.AdminAmigosBlogPage })));
const AdminAmigosAuthorizationsPage = lazy(() => import("../pages/AdminAmigosAuthorizationsPage").then((m) => ({ default: m.AdminAmigosAuthorizationsPage })));
const AmigosEventsPage = lazy(() => import("../pages/AmigosEventsPage").then((m) => ({ default: m.AmigosEventsPage })));
const AmigosBlogPage = lazy(() => import("../pages/AmigosBlogPage").then((m) => ({ default: m.AmigosBlogPage })));
const AmigosEditorPage = lazy(() => import("../pages/AmigosEditorPage").then((m) => ({ default: m.AmigosEditorPage })));
const AmigosGroupsPage = lazy(() => import("../pages/AmigosGroupsPage").then((m) => ({ default: m.AmigosGroupsPage })));
const AmigosGroupDetailPage = lazy(() => import("../pages/AmigosGroupDetailPage").then((m) => ({ default: m.AmigosGroupDetailPage })));
const AmigosMyArticlesPage = lazy(() => import("../pages/AmigosMyArticlesPage").then((m) => ({ default: m.AmigosMyArticlesPage })));
const AmigosPage = lazy(() => import("../pages/AmigosPage").then((m) => ({ default: m.AmigosPage })));
const AdminComposerDetailPage = lazy(() => import("../pages/AdminComposerDetailPage").then((m) => ({ default: m.AdminComposerDetailPage })));
const AdminComposersPage = lazy(() => import("../pages/AdminComposersPage").then((m) => ({ default: m.AdminComposersPage })));
const AdminSourceSuggestionsPage = lazy(() => import("../pages/AdminSourceSuggestionsPage").then((m) => ({ default: m.AdminSourceSuggestionsPage })));
const AdminProvidersPage = lazy(() => import("../pages/AdminProvidersPage").then((m) => ({ default: m.AdminProvidersPage })));
const AdminCorrectionsPage = lazy(() => import("../pages/AdminCorrectionsPage").then((m) => ({ default: m.AdminCorrectionsPage })));
const AdminFunnelPage = lazy(() => import("../pages/AdminFunnelPage").then((m) => ({ default: m.AdminFunnelPage })));
const AdminUserDetailPage = lazy(() => import("../pages/AdminUserDetailPage").then((m) => ({ default: m.AdminUserDetailPage })));
const AdminUsersPage = lazy(() => import("../pages/AdminUsersPage").then((m) => ({ default: m.AdminUsersPage })));
const AdminEntitiesPage = lazy(() => import("../pages/AdminEntitiesPage"));
const AdminWorkPersonAiPage = lazy(() => import("../pages/AdminWorkPersonAiPage").then((m) => ({ default: m.AdminWorkPersonAiPage })));
const AdminPaymentsPage = lazy(() => import("../pages/AdminPaymentsPage").then((m) => ({ default: m.AdminPaymentsPage })));
const AdminPage = lazy(() => import("../pages/AdminPage").then((m) => ({ default: m.AdminPage })));
const AdminQuotaPage = lazy(() => import("../pages/AdminQuotaPage").then((m) => ({ default: m.AdminQuotaPage })));
const AliasPage = lazy(() => import("../pages/AliasPage").then((m) => ({ default: m.AliasPage })));
const AuthCallbackPage = lazy(() => import("../pages/AuthCallbackPage").then((m) => ({ default: m.AuthCallbackPage })));
const CollaboratorsPage = lazy(() => import("../pages/CollaboratorsPage").then((m) => ({ default: m.CollaboratorsPage })));
const HowItWorksPage = lazy(() => import("../pages/HowItWorksPage").then((m) => ({ default: m.HowItWorksPage })));
const ToolsPage = lazy(() => import("../pages/ToolsPage").then((m) => ({ default: m.ToolsPage })));
const ConvertPdfPage = lazy(() => import("../pages/ConvertPdfPage").then((m) => ({ default: m.ConvertPdfPage })));
const ForComposersPage = lazy(() => import("../pages/ForComposersPage").then((m) => ({ default: m.ForComposersPage })));
const CollectionsPage = lazy(() => import("../pages/CollectionsPage").then((m) => ({ default: m.CollectionsPage })));
const CandidatesPage = lazy(() => import("../pages/CandidatesPage").then((m) => ({ default: m.CandidatesPage })));
const ComposerPage = lazy(() => import("../pages/ComposerPage").then((m) => ({ default: m.ComposerPage })));
const ComposerDetailPage = lazy(() =>
  import("../pages/ComposerDetailPage").then((m) => ({ default: m.ComposerDetailPage })),
);
const ComposersPage = lazy(() =>
  import("../pages/ComposersPage").then((m) => ({ default: m.ComposersPage })),
);
const WorksPage = lazy(() => import("../pages/WorksPage").then((m) => ({ default: m.WorksPage })));
const WorkPage = lazy(() => import("../pages/WorkPage").then((m) => ({ default: m.WorkPage })));
const CataloguesPage = lazy(() => import("../pages/CataloguesPage").then((m) => ({ default: m.CataloguesPage })));
const DiscoverPage = lazy(() => import("../pages/DiscoverPage").then((m) => ({ default: m.DiscoverPage })));
const EnsemblesPage = lazy(() => import("../pages/EnsemblesPage").then((m) => ({ default: m.EnsemblesPage })));
const EpochsPage = lazy(() => import("../pages/EpochsPage").then((m) => ({ default: m.EpochsPage })));
const GenresPage = lazy(() => import("../pages/GenresPage").then((m) => ({ default: m.GenresPage })));
const InstrumentsPage = lazy(() => import("../pages/InstrumentsPage").then((m) => ({ default: m.InstrumentsPage })));
const ExplorePage = lazy(() => import("../pages/ExplorePage").then((m) => ({ default: m.ExplorePage })));
const ViewerPage = lazy(() => import("../pages/ViewerPage").then((m) => ({ default: m.ViewerPage })));
const JobsPage = lazy(() => import("../pages/JobsPage").then((m) => ({ default: m.JobsPage })));
const FactsPage = lazy(() => import("../pages/KnowledgePages").then((m) => ({ default: m.FactsPage })));
const ObservationsPage = lazy(() => import("../pages/KnowledgePages").then((m) => ({ default: m.ObservationsPage })));
const SuggestionsPage = lazy(() => import("../pages/KnowledgePages").then((m) => ({ default: m.SuggestionsPage })));
const ProvidersPage = lazy(() => import("../pages/ProvidersPage").then((m) => ({ default: m.ProvidersPage })));
const SearchStudioPage = lazy(() => import("../pages/SearchStudioPage").then((m) => ({ default: m.SearchStudioPage })));
const SourceCatalogPage = lazy(() => import("../pages/SourceCatalogPage").then((m) => ({ default: m.SourceCatalogPage })));
const SourcesPage = lazy(() => import("../pages/SourcesPage").then((m) => ({ default: m.SourcesPage })));
const SupportOsapPage = lazy(() => import("../pages/SupportOsapPage").then((m) => ({ default: m.SupportOsapPage })));
const CorrectionsPage = lazy(() => import("../pages/CorrectionsPage").then((m) => ({ default: m.CorrectionsPage })));
const ContributionsPage = lazy(() => import("../pages/ContributionsPage").then((m) => ({ default: m.ContributionsPage })));
const AdminContributionsPage = lazy(() =>
  import("../pages/AdminContributionsPage").then((m) => ({ default: m.AdminContributionsPage })),
);
const WorkResolutionPage = lazy(() => import("../pages/WorkResolutionPage").then((m) => ({ default: m.WorkResolutionPage })));
const RepresentationPage = lazy(() =>
  import("../pages/RepresentationPage").then((m) => ({ default: m.RepresentationPage })),
);
const CookiePolicyPage = lazy(() => import("../pages/legal/LegalPages").then((m) => ({ default: m.CookiePolicyPage })));
const LegalNoticePage = lazy(() => import("../pages/legal/LegalPages").then((m) => ({ default: m.LegalNoticePage })));
const PrivacyPolicyPage = lazy(() => import("../pages/legal/LegalPages").then((m) => ({ default: m.PrivacyPolicyPage })));

// Routing is independent of navigation: navigation is a consequence of these routes.
export function AppRoutes() {
  useVisitTracker();
  return (
    <Suspense fallback={null}>
      <Routes>
        <Route element={<Layout />}>
          <Route path="/" element={<HomePage />} />
          <Route path="/explore" element={<ExplorePage />} />
          <Route path="/oidc/callback" element={<AuthCallbackPage />} />
          <Route path="/discover" element={<DiscoverPage />} />
          <Route path="/support" element={<SupportOsapPage />} />
          <Route path="/amigos" element={<AmigosPage />} />
          <Route path="/amigos/grupos" element={<AmigosGroupsPage />} />
          <Route path="/amigos/corales" element={<AmigosGroupsPage />} />
          <Route path="/amigos/grupo/:groupId" element={<AmigosGroupDetailPage />} />
          <Route path="/amigos/eventos" element={<AmigosEventsPage />} />
          <Route path="/amigos/articulos" element={<AmigosBlogPage />} />
          <Route path="/amigos/mis-articulos" element={<AmigosMyArticlesPage />} />
          <Route path="/amigos/editor" element={<AmigosEditorPage />} />
          <Route path="/amigos/editor/:articleId" element={<AmigosEditorPage />} />
          {/* Zona de usuario: gestión sin pasar por el menú Admin. */}
          <Route path="/mis/corales/:groupId" element={<AdminAmigosGroupPage />} />
          <Route path="/mis/anuncios" element={<AdminAmigosEventsPage mine />} />
          <Route path="/mis/blog" element={<AdminAmigosBlogPage mine />} />
          <Route path="/mis/aportaciones" element={<ContributionsPage />} />
          <Route path="/corrections" element={<CorrectionsPage />} />
          <Route path="/catalog" element={<SourceCatalogPage />} />
          <Route path="/sources" element={<SourcesPage />} />
          <Route path="/studio" element={<SearchStudioPage />} />
          <Route path="/composer" element={<ComposerPage />} />
          <Route path="/composers" element={<ComposersPage />} />
          <Route path="/epochs" element={<EpochsPage />} />
          <Route path="/genres" element={<GenresPage />} />
          <Route path="/catalogues" element={<CataloguesPage />} />
          <Route path="/instruments" element={<InstrumentsPage />} />
          <Route path="/ensembles" element={<EnsemblesPage />} />
          <Route path="/activity" element={<ActivityPage />} />
          <Route path="/account" element={<AccountPage />} />
          <Route path="/noticias" element={<NewsPage />} />
          <Route path="/notifications" element={<NotificationsPage />} />
          <Route path="/composers/:personId/:slug?" element={<ComposerDetailPage />} />
          <Route path="/about" element={<AboutPage />} />
          <Route path="/about/how-it-works" element={<HowItWorksPage />} />
          <Route path="/herramientas" element={<ToolsPage />} />
          <Route path="/tools" element={<ToolsPage />} />
          <Route path="/convertir-pdf" element={<ConvertPdfPage />} />
          <Route path="/para-compositores" element={<ForComposersPage />} />
          <Route path="/for-composers" element={<ForComposersPage />} />
          <Route path="/colecciones" element={<CollectionsPage />} />
          <Route path="/colecciones/:slug" element={<CollectionsPage />} />
          <Route path="/aviso-legal" element={<LegalNoticePage />} />
          <Route path="/privacidad" element={<PrivacyPolicyPage />} />
          <Route path="/cookies" element={<CookiePolicyPage />} />
          <Route path="/viewer" element={<ViewerPage />} />
          <Route path="/collaborators" element={<CollaboratorsPage />} />
          <Route path="/candidates" element={<CandidatesPage />} />
          <Route path="/obras" element={<WorksPage />} />
          <Route path="/obras/:id/:slug?" element={<WorkPage />} />
          <Route path="/app/obras/:id" element={<AppAlias base="obras" />} />
          <Route path="/app/composers/:id" element={<AppAlias base="composers" />} />
          <Route path="/representacion/:id" element={<RepresentationPage />} />
          <Route path="/resolution" element={<WorkResolutionPage />} />
          <Route path="/knowledge" element={<Navigate to="/knowledge/observations" replace />} />
          <Route path="/knowledge/observations" element={<ObservationsPage />} />
          <Route path="/knowledge/facts" element={<FactsPage />} />
          <Route path="/knowledge/suggestions" element={<SuggestionsPage />} />
          <Route path="/providers" element={<ProvidersPage />} />
          <Route path="/jobs" element={<JobsPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
        <Route element={<AdminLayout />}>
          <Route path="/admin" element={<AdminPage />} />
          <Route path="/admin/users" element={<AdminUsersPage />} />
          <Route path="/admin/entities" element={<AdminEntitiesPage />} />
          <Route path="/admin/payments" element={<AdminPaymentsPage />} />
          <Route path="/admin/users/:userId" element={<AdminUserDetailPage />} />
          <Route path="/admin/composers" element={<AdminComposersPage />} />
          <Route path="/admin/composers/:personId" element={<AdminComposerDetailPage />} />
          <Route path="/admin/aliases" element={<AliasPage />} />
          <Route path="/admin/source-suggestions" element={<AdminSourceSuggestionsPage />} />
          <Route path="/admin/providers" element={<AdminProvidersPage />} />
          <Route path="/admin/quota" element={<AdminQuotaPage />} />
          <Route path="/admin/funnel" element={<AdminFunnelPage />} />
          <Route path="/admin/estadisticas" element={<AdminFunnelPage />} />
          <Route path="/admin/corrections" element={<AdminCorrectionsPage />} />
          <Route path="/admin/contributions" element={<AdminContributionsPage />} />
          <Route path="/admin/jobs" element={<JobsPage />} />
          <Route path="/admin/work-person-ai" element={<AdminWorkPersonAiPage />} />
          <Route path="/admin/amigos" element={<AdminAmigosGroupsPage />} />
          <Route path="/admin/amigos/taxonomia" element={<AdminTaxonomyPage />} />
          <Route path="/admin/amigos/corales" element={<AdminAmigosGroupsPage kind="coral" />} />
          <Route path="/admin/amigos/eventos" element={<AdminAmigosEventsPage />} />
          <Route path="/admin/amigos/blog" element={<AdminAmigosBlogPage />} />
          <Route path="/admin/amigos/autorizaciones" element={<AdminAmigosAuthorizationsPage />} />
          <Route path="/admin/amigos/nuevo" element={<AdminAmigosGroupNewPage />} />
          <Route path="/admin/amigos/:groupId" element={<AdminAmigosGroupPage />} />
        </Route>
      </Routes>
    </Suspense>
  );
}


