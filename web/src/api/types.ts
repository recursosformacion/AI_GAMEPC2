// Public contract types of the OSAP REST API (V3.1). Independent of the domain model.

export interface SuccessEnvelope<T> {
  success: true;
  request_id: string;
  data: T;
}

export interface ErrorBody {
  code: string;
  message: string;
  details: Record<string, unknown>;
}

export interface ErrorEnvelope {
  success: false;
  request_id: string;
  error: ErrorBody;
}

export type Envelope<T> = SuccessEnvelope<T> | ErrorEnvelope;

// Colaboradores públicos (GET /api/v1/public/collaborators). Solo con consentimiento de
// cuenta (`nickname_public_consent`); no incluye user_id, name ni datos internos.
export interface CollaboratorRecognition {
  type: string;
  granted_at: string;
}

export interface Collaborator {
  nickname: string;
  recognitions: CollaboratorRecognition[];
}

// Épocas históricas (GET /api/v1/epochs).
export interface Epoch {
  id: number;
  title: string;
  year_start: number | null;
  year_end: number | null;
  description: string;
  works_count?: number;
}

// Clasificación (endpoints independientes del menú/ruta).
export interface Genre {
  id: number;
  name: string;
  description: string;
  works_count?: number;
}

export interface Catalogue {
  id: number;
  prefix: string;
  composer: string;
  catalogue_name: string;
  creator: string;
  ordering_criterion: string;
  description: string;
}

export interface InstrumentCategory {
  id: number;
  code: string;
  name: string;
  mb_type: string;
  parent_id: number | null;
  sort: number;
}

export interface Instrument {
  id: number;
  code: string;
  category_id: number;
  name_en: string;
  name_es: string;
  aliases: object[] | null;
  imslp_codes: object[] | null;
  clef: string | null;
  sort: number;
  works_count?: number;
}

export interface Ensemble {
  id: number;
  code: string;
  name: string;
  description: string | null;
}

export interface SearchRequest {
  query: string;
  limit: number;
  page?: number;
  composer?: string | null;
  title?: string | null;
  catalogue?: string | null;
  instrumentation?: string | null;
  language?: string | null;
  formats?: string[];
  providers?: string[];
  /** Formación vocal (términos normalizados). Solo lo consume el provider CPDL. */
  voices?: string[];
  /** Macro-familias de género (nombres visibles del catálogo `genres`). Solo el índice
   *  local (obras OMR categorizadas) las aplica; otras fuentes las ignoran. */
  genres?: string[];
}

export interface WorkInfo {
  work_id: string;
  title: string;
  composer: string | null;
  catalogue: string | null;
  collection?: string | null;
}

export interface WorkSearchItem {
  id: number;
  title: string;
  composer?: string | null;
  catalogue?: string | null;
  year?: number | null;
  genre?: string | null;
  instrumentation?: string | null;
  attribution?: string | null;
  public_id?: string | null;
  slug?: string | null;
  representations?: number | null;
  providers?: number | null;
}

export interface WorkSearchResponse {
  items: WorkSearchItem[];
  total?: number;
}

export interface RepresentationInfo {
  id: string;
  provider: string;
  format: string;
  confidence: number;
  /** Link a la fuente original (para abrir cuando no hay fichero servible). */
  url?: string | null;
  title?: string | null;
  /** Hay fichero descargable vía el endpoint de descarga. */
  available?: boolean;
  /** Metadatos específicos de la fuente (p. ej. voicing CPDL). Nunca se copian a works. */
  metadata?: Record<string, unknown> | null;
}

export interface EvidenceInfo {
  source: string;
  code: string;
  score: number;
}

export interface WorkRelationships {
  aliases?: string[];
  related_catalogues?: string[];
  editions?: string[];
  parent_work?: string | null;
  movements?: string[];
}

export interface SearchResultItem {
  work: WorkInfo;
  representation: RepresentationInfo;
  representations?: RepresentationInfo[];
  score: number;
  evidence: EvidenceInfo[];
  relationships?: WorkRelationships | null;
}

export interface SearchResponse {
  search_id: string;
  results: SearchResultItem[];
  total?: number;
  page?: number;
  per_page?: number;
  status?: "running" | "done" | "error";
  progress?: number;
  providers?: string[];
}

export interface JobCreateRequest {
  type: string;
}

export interface JobResponse {
  job_id: string;
  type: string;
  state: string;
  progress: number;
  result: Record<string, unknown>;
}

export interface ProviderResponse {
  provider_id: string;
  name: string;
  available: boolean;
  formats: string[];
  last_sync: string | null;
  description?: Record<string, string>;
  website?: string | null;
}

export interface KnowledgeObservation {
  execution_id: string;
  source: string;
  field: string;
  value: string;
  provider: string | null;
}

export interface KnowledgeFact {
  fact_type: string;
  field: string;
  value: string;
  count: number;
}

export interface KnowledgeSuggestion {
  suggestion_type: string;
  field: string;
  source_value: string;
  target_value: string;
  reason: string;
}

export interface SystemHealth {
  status: string;
}

export interface SystemVersion {
  version: string;
}

export interface SystemStatistics {
  providers: number;
  searches: number;
  jobs: number;
  knowledge_observations: number;
  knowledge_facts: number;
  knowledge_suggestions: number;
}

export interface RepositorySourceSummary {
  source_id: string;
  name: string;
  type: string;
  origin: string;
  trust: string;
  status: string;
  quality: number;
  quality_label: string;
  updated_at: string;
}

export interface SourceObservation {
  date: string;
  text: string;
}

export interface RepositorySource {
  source_id: string;
  name: string;
  type: string;
  origin: string;
  trust: string;
  status: string;
  quality: number;
  quality_label: string;
  updated_at: string;
  representations: number;
  works: number;
  composers: number;
  formats: string[];
  catalogues: string[];
  duplicate_percent: number;
  coverage: string[];
  capabilities: string[];
  description: string;
  license: string;
  website: string;
  contact: string;
  notes: string;
  observations: SourceObservation[];
  tags: string[];
  community_rating: number;
  reviews: number;
  searches: number;
  downloads: number;
  contributions: number;
  availability: number;
}

export interface SessionSource {
  source_id: string;
  name: string;
  type: string;
  location: string;
  status: string;
  analysis: Record<string, unknown>;
  created_at: string;
}

export interface SessionSourceCreate {
  name: string;
  type: string;
  location: string;
}

export interface ResolutionSessionCreateRequest {
  query?: string | null;
  works?: Array<{ title: string; composer?: string | null }> | null;
  providers?: string[] | null;
}

export interface ResolutionProgress {
  acquired_pages?: number;
  acquired_works?: number;
  items_total?: number;
  items_resolved?: number;
  items_ambiguous?: number;
  items_not_found?: number;
  providers?: Record<string, { pages?: number; works?: number; retries?: number }>;
}

export interface ResolutionSelection {
  provider?: string | null;
  format?: string | null;
  source_id?: string | null;
  url?: string | null;
  quality_level?: number | null;
  quality_score?: number | null;
  reason?: string | null;
  alternatives?: Array<{ provider: string; format: string; url: string }>;
  warnings?: string[];
}

export interface ResolutionSession {
  session_id: string;
  status: string;
  query?: string | null;
  providers?: string[];
  progress?: ResolutionProgress;
  created_at: string;
  updated_at: string;
  expires_at: string;
  error?: string | null;
  selection?: ResolutionSelection | null;
}

export interface DiscoverSource {
  source_id: string;
  name: string;
  type: string;
  origin: string;
  trust: string;
  quality: number;
  url: string;
}

export interface SearchModelCriteria {
  key: string;
  label: string;
}

export interface SearchModelBlock {
  id: string;
  label: string;
  kind: string;
  criteria: SearchModelCriteria[];
  options: string[];
}

export interface SearchModel {
  blocks: SearchModelBlock[];
}

export interface IntentResponse {
  type: string;
  label: string;
  composer?: string | null;
}

// --- compositores (consulta pública + fusión admin) -------------------------

export interface ComposerSummary {
  id: string;
  name: string;
  status: string;
  aliases_count: number;
  works_count: number;
  review_status: string | null;
  birth_year?: string | null;
  death_year?: string | null;
  biography_nationality?: string | null;
  biography_summary?: string | null;
  roles?: string[];
}

export interface ComposerList {
  items: ComposerSummary[];
  total: number;
}

export interface ComposerCreationEvidence {
  person_id: string;
  extracted_author: string | null;
  work_id: number | null;
  work_title: string | null;
  provider: string | null;
  resource_reference: string | null;
}

export interface ComposerDetail {
  id: string;
  name: string;
  status: string;
  aliases: string[];
  works_count: number;
  merged_into: string | null;
  merged_at: string | null;
  creation_evidence: ComposerCreationEvidence[];
  review_status: string | null;
  reviewed_at: string | null;
  visible?: boolean;
  given_name?: string | null;
  family_name?: string | null;
  sort_name?: string | null;
  birth_year?: string | null;
  death_year?: string | null;
  biography_summary?: string | null;
  biography_era?: string | null;
  biography_nationality?: string | null;
  biography_key_works?: string[];
  biography_key_fact?: string | null;
  biography_references?: string[];
  identifiers?: Array<{ id?: string; type?: string; value?: string; url?: string }>;
  evidence?: Array<{ source?: string; code?: string; score?: number; reason?: string }>;
  cluster_id?: string | null;
  review_reason?: string | null;
}

export interface ComposerWorkRef {
  work_id: number;
  title: string | null;
  person_id: string | null;
  tags: string | null;
}export interface ComposerWorks {
  items: ComposerWorkRef[];
  total: number;
}

export interface ComposerIndexWork {
  work_id: string;
  title: string;
  catalogue?: string | null;
  year?: number | null;
  representations?: number;
  providers?: number;
  has_dalitio?: boolean;
}

export interface ComposerIndexWorks {
  items: ComposerIndexWork[];
  total: number;
}

export interface MergeComposersResult {
  target_id: string;
  sources_merged: string[];
  aliases_transferred: number;
  works_moved: number;
  merge_operation_id: string | null;
}

export interface Alias {
  id: number;
  alias: string;
  normalized_alias: string;
}

export interface MoveAliasResult {
  alias: Alias;
}

export interface PromoteAliasResult {
  person_id: string;
  name: string;
}

export interface SetAttributionResult {
  works_affected: number;
}

// --- identidad (navegación de autenticación) --------------------------------

export interface FrontendUser {
  user_id: string;
  roles: string[];
  email_verified: boolean;
  name?: string | null;
  nickname?: string | null;
  phone?: string | null;
  email?: string | null;
  memberships?: EntityMembership[];
}

export type EntityKind =
  | "coral"
  | "orquesta"
  | "grupo"
  | "banda"
  | "ensemble"
  | "escuela"
  | "iglesia";
export type MembershipStatus = "pending" | "approved" | "rejected";

export interface EntityMembership {
  id: string;
  entity_id: string;
  entity_name: string;
  entity_kind: EntityKind;
  entity_email: string | null;
  status: MembershipStatus;
  is_representative: boolean;
  is_manager?: boolean;
  requested_at: string;
  decided_at: string | null;
}

export interface EntityListItem {
  id: string;
  name: string;
  kind: EntityKind;
}

export interface AdminEntity {
  id: string;
  name: string;
  kind: EntityKind;
  email: string | null;
  representative_user_id: string | null;
  representative_name: string | null;
}

export interface EntityRequest {
  id: string;
  entity_id: string;
  entity_name: string;
  entity_kind: EntityKind;
  user_id: string;
  nickname: string | null;
  name: string | null;
  requested_at: string;
}

export interface AuthSession {
  access_token: string;
  refresh_token: string;
  user_id: string;
  roles: string[];
  email_verified: boolean;
}

export interface VoteResponse {
  work_id: string;
  vote: number;
  voted_at: string;
  vote_day: string;
}

export interface Statistics {
  rating: number | null;
  adjusted_rating: number | null;
  vote_count: number;
  work_count: number;
  confidence: number | null;
  calculated_at: string | null;
}

export interface WorkStatistics extends Statistics {
  work_id: string;
}

export interface ComposerStatistics extends Statistics {
  person_id: string;
}

export interface VotesOverview {
  total_votes: number;
  top_works: Array<{ work_id: string; vote_count: number; rating: number | null; work_count: number }>;
  top_composers: Array<{ person_id: string; vote_count: number; rating: number | null; work_count: number }>;
  last_execution: { kind: string; status: string; started_at: string; finished_at: string } | null;
}

export interface WorkResource {
  relative_path?: string | null;
  format?: string | null;
  file_id?: number | null;
  available?: boolean;
  url?: string | null;
}

export interface WorkDetailWork {
  id?: number | null;
  title?: string | null;
  composer?: string | null;
  person_id?: string | null;
  artist?: string | null;
  tags?: string | null;
  catalogue?: string | null;
}

export interface WorkDetail {
  work: WorkDetailWork;
  resources: WorkResource[];
}

export interface SystemHealth {
  status: string;
  storage_target: string | null;
  read_only: boolean;
  dev_auth_bypass?: boolean;
  mode?: string;
}

export interface SourcePreview {
  ok: boolean;
  fields: string[];
  error: string | null;
}

export interface SourceSuggestion {
  id: string;
  name: string;
  type: string;
  location: string;
  mapping: Record<string, unknown>;
  requested_by: string;
  status: string;
  admin_message: string | null;
  created_at: string;
}

export interface CorrectionRequestRead {
  id: string;
  kind: string;
  entity_id?: string | null;
  entity_provider?: string | null;
  field?: string | null;
  current_value?: string | null;
  proposed_value?: string | null;
  message: string;
  contact_email?: string | null;
  requested_by?: string | null;
  requested_by_name?: string | null;
  requested_by_email?: string | null;
  status: string;
  admin_message?: string | null;
  created_at: string;
}

export interface RepresentationInput {
  id?: string | null;
  provider: string;
  format: string;
  url: string;
  title?: string | null;
}

export interface RepresentationSelection {
  work_id: string;
  representations_known: number;
  candidates_usable: number;
  status: string;
  message: string;
  selected: {
    provider?: string;
    format?: string;
    url?: string;
    source_id?: string;
    title?: string | null;
    quality_level?: number | null;
    quality_score?: number | null;
    reason?: string;
  } | null;
  errors?: string[];
}

export interface OpProvider {  provider_id: string;
  name: string;
  kind: string;
  base_url: string | null;
  description: Record<string, string> | string | null;
  wired: number | boolean;
  config: Record<string, unknown> | string;
  endpoints: Record<string, unknown> | string;
  mapping: Record<string, unknown> | string;
  resources: Record<string, unknown> | string;
  transforms: Record<string, unknown> | string;
  created_at: string;
}

export interface AdminOverview {
  composers: Record<string, number>;
  source_suggestions_pending: number;
  source_suggestions: Record<string, number>;
  storage: {
    archives: number;
    entries: number;
    files: number;
    downloaded_tar: number;
    materialized: number;
    pending: number;
    bytes: number;
  };
}

export interface RegisterResult {
  user_id: string | null;
  verification_token: string | null;
  message: string;
}

export interface VerifyEmailResult {
  message: string;
}

export interface AnalyticsMeProvider {
  provider: string;
  downloads: number;
  bytes: number;
}

export interface AnalyticsMePeriod {
  from_day: string;
  to_day: string;
}

export interface AnalyticsMeAccess {
  stage: string;
  tier: string;
}

export interface AnalyticsMeQuota {
  limit: number;
  used: number;
  remaining: number;
}

export interface AnalyticsMeDownloads {
  count: number;
  bytes: number;
  providers: AnalyticsMeProvider[];
}

export interface AnalyticsMe {
  period: AnalyticsMePeriod;
  access: AnalyticsMeAccess;
  quota: AnalyticsMeQuota;
  downloads: AnalyticsMeDownloads;
}

// Mi Actividad (panel personal). Compone datos propios: cuota/descargas, aportaciones,
// pendientes, descargas detalladas, impacto y actividad reciente.
export interface ActivityContribution {
  id: number;
  operation: string;
  target_kind: string;
  target_id?: string | null;
  status: string;
  created_at: string;
  updated_at: string;
}

export interface ActivityDownloadRow {
  day: string;
  provider: string;
  work_id: string;
  title?: string;
  path?: string | null;
  format: string;
  quantity: number;
  bytes: number;
}

export interface ActivityRecentItem {
  at: string;
  kind: string;
  contribution_id: number;
  status: string;
}

export interface ActivityImpactWork {
  work_id: string;
  downloads: number;
  bytes: number;
}

export interface ActivityWork {
  work_id?: string | null;
  resource_id: number;
  file_id?: number | null;
  representation_id?: string | null;
  contribution_id: number;
}

export interface ActivityStats {
  downloads_by_day: { day: string; downloads: number; bytes: number }[];
  contributions_by_day: { day: string; count: number }[];
}

export interface ActivityMe {
  user_id: string;
  period: AnalyticsMePeriod;
  access: AnalyticsMeAccess;
  quota: AnalyticsMeQuota;
  summary: {
    downloads: number;
    bytes: number;
    contributions_total: number;
    contributions_accepted: number;
    contributions_pending: number;
    works: number;
  };
  my_downloads: ActivityDownloadRow[];
  my_works: ActivityWork[];
  my_contributions: ActivityContribution[];
  pending: ActivityContribution[];
  impact: { downloads: number; bytes: number; works: ActivityImpactWork[] };
  stats: ActivityStats;
  recent: ActivityRecentItem[];
}

export interface FunnelMetricsPeriod {
  from_day: string;
  to_day: string;
}

export interface FunnelEventCounts {
  anon_limit_reached: number;
  registered: number;
  user_limit_reached: number;
  membership_activated: number;
  membership_lapsed: number;
  promotion_applied: number;
  promotion_reverted: number;
}

export interface FunnelConversions {
  anon_to_user: number;
  user_to_donor: number;
}

export interface FunnelDownloadProvider {
  provider: string;
  total: number;
}

export interface FunnelDownloads {
  total: number;
  anonymous: number;
  registered: number;
  by_provider: FunnelDownloadProvider[];
}

export interface FunnelMetrics {
  period: FunnelMetricsPeriod;
  events: FunnelEventCounts;
  users: FunnelEventCounts;
  conversions: FunnelConversions;
  downloads: FunnelDownloads;
}

// --- atribución asistida por IA (propuestas + revisión humana) ---------------

export type WorkAiResolution = "identified" | "anonymous" | "traditional" | "unknown";
export type WorkAiPersonMatch = "matched" | "ambiguous" | "unresolved" | "not_applicable";
export type WorkAiProposalStatus = "pending" | "accepted" | "rejected" | "uncertain";
export type WorkAiReviewAction = "accept" | "reject" | "uncertain";

/** Una propuesta de atribución de la IA: hipótesis pendiente de revisión humana. */
export interface WorkAiProposal {
  id: number;
  work_id: number;
  work_title?: string | null;
  work_note?: string | null;
  batch_id?: string | null;
  resolution: WorkAiResolution;
  person_match: WorkAiPersonMatch;
  candidate_person_id?: string | null;
  candidate_name?: string | null;
  role_id?: number | null;
  role_name?: string | null;
  status: WorkAiProposalStatus;
  confidence?: number | null;
  model?: string | null;
  prompt_version?: string | null;
  answer_json?: string | null;
  evidence_json?: string | null;
  review_note?: string | null;
  reviewed_by?: string | null;
  reviewed_at?: string | null;
  created_at?: string | null;
}

export interface WorkAiProposalPage {
  items: WorkAiProposal[];
  total: number;
}

/** Resultado de pedir una propuesta: `reused=true` significa que no se consultó a la IA. */
export interface WorkAiProposalResult {
  proposal: WorkAiProposal;
  reused: boolean;
}

/** Obra reciente para la portada ("últimas novedades"). `path` ya es la ruta canónica. */
export interface RecentWork {
  work_id: string;
  title: string;
  composer?: string | null;
  path: string;
}

export interface RecentWorkList {
  items: RecentWork[];
}

/** Obras más consultadas (portada). `basis` indica la métrica usada por el servidor. */
export interface PopularWorkList {
  basis: "consults" | "downloads";
  items: RecentWork[];
}

/** Ficha pública de una representación (`/representacion/<id>`). */
export interface RepresentationSheet {
  id: string;
  provider: string;
  format: string;
  title: string;
  composer?: string | null;
  catalogue?: string | null;
  work_id: string;
  work_path: string;
  download_url?: string | null;
  site?: string | null;
  canonical_url: string;
  description: string;
}

/** Sondeo del fichero externo: ¿puede el servidor leerlo para el visor? */
export interface RepresentationProbe {
  readable: boolean;
  origin?: "osap" | "provider";
  status?: number;
  content_type?: string;
  reason?: string;
}

/** Ficha pública de obra del índice (la misma fuente que la página SEO). */
export interface PublicWorkRepresentation {
  id?: string | null;
  provider: string;
  format: string;
  title?: string | null;
  url?: string | null;
  downloadable: boolean;
}

export interface PublicWorkStats {
  consults: number;
  downloads: number;
  download_bytes: number;
  last_day?: string | null;
}

export interface PublicWork {
  work: {
    work_id: string;
    title: string;
    composer?: string | null;
    catalogue?: string | null;
    year?: number | null;
    instrumentation?: string | null;
    updated_at?: string | null;
    source_count?: number | null;
    stats?: PublicWorkStats | null;
  };
  representations: PublicWorkRepresentation[];
}

export interface OsapWorkDetails {
  id: number;
  composer?: string | null;
  person_id?: string | null;
  title: string;
  subtitle?: string | null;
  artist?: string | null;
  song_name?: string | null;
  genre?: string | null;
  opus?: string | null;
  catalogue?: string | null;
  musical_key?: string | null;
  year?: number | null;
  instrumentation?: string | null;
  language?: string | null;
  tags?: string | null;
  duration?: string | null;
  measures?: number | null;
  pages?: number | null;
  parts?: number | null;
  complexity?: string | null;
  license?: string | null;
  public_domain?: boolean | null;
  description?: string | null;
  attribution_type?: string | null;
  attribution_note?: string | null;
  genres?: string[];
  instruments?: string[];
  parts_names?: string[];
  source_url?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
}

// --- «Los amigos» (grupos, artículos y recursos) -----------------------------

export type AmigosGroupKind = "coral";
export type AmigosGroupStatus = "active" | "inactive";
export type AmigosEditorialMode = "direct" | "moderated";
export type AmigosMemberRole = "admin" | "collaborator";
export type AmigosMemberStatus = "active" | "revoked";
export type AmigosArticleStatus = "draft" | "pending" | "published" | "withdrawn";
export type AmigosMediaKind = "video" | "photo";

export interface AmigosGroupLink {
  kind: "facebook" | "instagram" | "other" | string;
  url: string;
  label?: string | null;
}

export interface AmigosGroup {
  id: string;
  slug: string;
  name: string;
  kind: AmigosGroupKind | string;
  description?: string | null;
  technical_description?: string | null;
  join_code?: string | null;
  join_code_expires_at?: string | null;
  admin_roles?: string[];
  musical_roles?: string[];
  image_url?: string | null;
  website?: string | null;
  email?: string | null;
  logo_url?: string | null;
  links?: AmigosGroupLink[];
  status: AmigosGroupStatus | string;
  editorial_mode: AmigosEditorialMode | string;
  created_at?: string;
  updated_at?: string;
}

export interface AmigosMedia {
  kind: AmigosMediaKind | string;
  url: string;
  provider?: string | null;
  video_id?: string | null;
  caption?: string | null;
  credit?: string | null;
  position?: number;
}

export interface AmigosMediaInput {
  kind: AmigosMediaKind;
  url: string;
  caption?: string | null;
  credit?: string | null;
}

export interface AmigosArticle {
  id: string;
  group_id: string;
  group_slug?: string | null;
  group_name?: string | null;
  title: string;
  slug: string;
  event_date: string;
  summary?: string | null;
  body: string;
  cover_url?: string | null;
  author_user_id: string;
  status: AmigosArticleStatus | string;
  published_at?: string | null;
  created_at?: string;
  updated_at?: string;
  media: AmigosMedia[];
}

export interface AmigosArticleList {
  items: AmigosArticle[];
  total: number;
}

export interface AmigosMember {
  group_id: string;
  user_id: string;
  role: AmigosMemberRole | string;
  status: AmigosMemberStatus | string;
  admin_role_id?: string | null;
  musical_role_id?: string | null;
  section_id?: string | null;
  created_at?: string;
  updated_at?: string;
}

export interface AmigosMemberList {
  items: AmigosMember[];
  total: number;
}

/** Grupo con el rol del usuario autenticado (para el editor de artículos). */
export interface AmigosMyGroup {
  group: AmigosGroup;
  role: AmigosMemberRole | string;
  admin_role_id?: string | null;
  musical_role_id?: string | null;
  section_id?: string | null;
}

export interface AmigosArticleCreateInput {
  title: string;
  event_date: string;
  body: string;
  summary?: string | null;
  cover_url?: string | null;
  media?: AmigosMediaInput[];
  action: "draft" | "publish";
}

export interface AmigosArticleUpdateInput {
  title?: string;
  event_date?: string;
  body?: string;
  summary?: string | null;
  cover_url?: string | null;
  media?: AmigosMediaInput[];
}

export type AmigosFormationType =
  | "mixed"
  | "equal_voices"
  | "children"
  | "youth"
  | "male"
  | "female"
  | "other";

/** Ficha estructurada propia del tipo de grupo «coral» (especialización de un grupo). */
export interface AmigosCoralDetails {
  group_id: string;
  kind?: string;
  foundation_date?: string | null;
  dissolution_date?: string | null;
  locality?: string | null;
  region?: string | null;
  country_code?: string | null;
  venue?: string | null;
  formation_type?: AmigosFormationType | string | null;
  member_count?: number | null;
  website?: string | null;
  public_email?: string | null;
  director_person_id?: string | null;
  director_label?: string | null;
  linked_entity?: string | null;
  repertoire: string[];
  languages: string[];
  places: string[];
}

export type AmigosCoralDetailsInput = Partial<
  Omit<AmigosCoralDetails, "group_id" | "kind" | "repertoire" | "languages" | "places">
> & {
  repertoire?: string[];
  languages?: string[];
  places?: string[];
};

// --- Agenda: actuaciones y eventos -------------------------------------------

export interface AmigosEventGroupRef {
  group_id: string;
  role: string;
}

export interface AmigosEvent {
  id: string;
  slug: string;
  title: string;
  summary?: string | null;
  description?: string | null;
  technical_description?: string | null;
  join_code?: string | null;
  join_code_expires_at?: string | null;
  admin_roles?: string[];
  musical_roles?: string[];
  image_url?: string | null;
  kind: string;
  modality: string;
  event_status: string;
  editorial_status: string;
  starts_on: string;
  starts_at?: string | null;
  ends_on?: string | null;
  ends_at?: string | null;
  timezone?: string | null;
  registration_deadline?: string | null;
  venue_name?: string | null;
  venue_address?: string | null;
  locality?: string | null;
  region?: string | null;
  country_code?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  map_url?: string | null;
  organizer_name?: string | null;
  organizer_website?: string | null;
  event_url?: string | null;
  tickets_url?: string | null;
  price?: string | null;
  access_info?: string | null;
  public_contact?: string | null;
  organizer_group_id?: string | null;
  last_verified_on?: string | null;
  author_user_id?: string;
  published_at?: string | null;
  created_at?: string;
  updated_at?: string;
  weight?: number;
  views?: number;
  expands?: number;
  buys?: number;
  source_email?: string | null;
  source_note?: string | null;
  groups: AmigosEventGroupRef[];
}

export type AmigosEventInput = Partial<
  Omit<AmigosEvent, "id" | "slug" | "editorial_status" | "author_user_id" | "created_at" | "updated_at" | "published_at" | "groups" | "views" | "expands" | "buys">
> & {
  title: string;
  starts_on: string;
  groups?: AmigosEventGroupRef[];
  action?: "draft" | "publish";
};

export interface AmigosEventList {
  items: AmigosEvent[];
  total: number;
}

// --- Autorizaciones editoriales (blog/agenda) --------------------------------

export type AmigosAuthorizationScope = "blog" | "events";

export interface AmigosAuthorization {
  user_id: string;
  scope: AmigosAuthorizationScope | string;
  direct_publish: boolean;
  created_at?: string;
}

/** Permisos del usuario en «Los amigos» (zona de usuario, sin pasar por Admin). */
export interface AmigosMyPermissions {
  global_admin: boolean;
  groups: { group_id: string; role: string }[];
  events: boolean;
  blog: boolean;
}



export interface AppNotification {
  id: number;
  user_id?: string | null;
  kind: string;
  title: string;
  body: string;
  link?: string | null;
  created_at: string;
  read_at?: string | null;
}

export interface NotificationList {
  items: AppNotification[];
  unread: number;
}


export interface WorkspaceLibraryItem {
  id: string;
  kind: "local_work" | "osap_reference";
  work_id?: string | null;
  provider?: string | null;
  external_work_id?: string | null;
  external_resource_id?: string | null;
  title: string;
  subtitle?: string | null;
  metadata?: Record<string, unknown> | null;
  created_at: string;
  updated_at: string;
}

export interface WorkspaceCollection {
  id: string;
  name: string;
  description?: string | null;
  item_count: number;
}

export interface WorkspaceLibrary {
  items: WorkspaceLibraryItem[];
  collections: WorkspaceCollection[];
}

export interface WorkspaceReferenceInput {
  provider?: string;
  work_id: string;
  representation_id?: string | null;
  title: string;
  subtitle?: string | null;
  metadata?: Record<string, unknown> | null;
}


export interface NewsItem {
  news_item_id: number;
  publication_id: number | null;
  title: string;
  summary: string;
  url: string | null;
  published_at: string | null;
  publisher: string | null;
  channel: string | null;
  language: string;
  content_type: string | null;
  score: number;
  matched: string[];
}

export interface NewsFeed {
  items: NewsItem[];
  language: string;
  languages: string[];
  topics: string[];
  opt_in: boolean;
  personalized: boolean;
  window_days: number;
}

export interface AmigosCatalogItem {
  id?: string | null;
  scope: "admin" | "musical" | "section";
  code?: string | null;
  name: string;
  parent_id?: string | null;
  sort_order?: number;
}

export interface TaxonomyType {
  code: string;
  parent_code?: string | null;
  name: string;
  kind: string;
  sort_order?: number;
}

export interface TaxonomyRole {
  id?: string;
  type_code: string;
  scope: "admin" | "musical";
  code: string;
  name: string;
}

export interface TaxonomySection {
  id?: string;
  type_code: string;
  code: string;
  name: string;
}

export interface Taxonomy {
  types: TaxonomyType[];
  roles: TaxonomyRole[];
  sections: TaxonomySection[];
}

export interface AmigosGroupCatalog {
  admin: AmigosCatalogItem[];
  musical: AmigosCatalogItem[];
  section: AmigosCatalogItem[];
}

export interface NewsTopic {
  code: string;
  name: string;
  description: string;
}

// --- Aportaciones (contributions) -------------------------------------------

export interface ContributionRelationInput {
  relation_kind: "musical" | "contribution";
  relation_code: string;
  person_id?: string | null;
  person_name?: string | null;
}

export interface ContributionCreateInput {
  operation: "create_work" | "add_representation" | "add_resource";
  target_kind: "work" | "representation" | "resource";
  target_id?: string | null;
  declared_source?: string | null;
  payload?: Record<string, unknown>;
  relations?: ContributionRelationInput[];
}

export interface ContributionRelationRead {
  id: number;
  relation_kind: string;
  relation_code: string;
  person_id?: string | null;
  person_name?: string | null;
  person_resolution_status: "resolved" | "needs_person_resolution" | "not_applicable" | string;
  validation_status: "pending" | "accepted" | "rejected" | string;
  materialized: boolean;
}

export interface ContributionArtifactRead {
  id: number;
  file_id: number;
  kind?: string | null;
  sha256?: string | null;
}

export interface ContributionRead {
  id: number;
  actor_user_id: string;
  operation: string;
  target_kind: string;
  target_id?: string | null;
  declared_source?: string | null;
  rights_declaration?: string | null;
  resource_kind?: string | null;
  idempotency_key?: string | null;
  status: "draft" | "submitted" | "in_review" | "accepted" | "rejected" | "withdrawn" | string;
  reviewed_by?: string | null;
  reviewed_at?: string | null;
  review_note?: string | null;
  created_at: string;
  updated_at: string;
  relations: ContributionRelationRead[];
  artifacts: ContributionArtifactRead[];
}

export interface ContributionListRead {
  items: ContributionRead[];
  total: number;
}








