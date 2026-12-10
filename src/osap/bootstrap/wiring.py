import logging
import os
import socket
from pathlib import Path
from typing import Any

import pymysql

from src.osap.application.collaborators import ComposePublicCollaboratorsUseCase
from src.osap.application.composers_service import ComposersService
from src.osap.application.votes_service import VotesService
from src.osap.bootstrap.configuration import Configuration, ConfigurationError, load_configuration
from src.osap.bootstrap.container import Container
from src.osap.domain.event import Event
from src.osap.domain.ranking_config import RankingConfig
from src.osap.infrastructure.adapters.export.musicxml import MusicXmlExporter
from src.osap.infrastructure.adapters.library.local import LocalLibrary
from src.osap.infrastructure.adapters.validation import BasicValidator
from src.osap.infrastructure.auth.auth_proxy_client import AuthProxyClient
from src.osap.infrastructure.auth.oidc_rp_client import OidcRpClient
from src.osap.infrastructure.auth.public_profiles_client import PublicProfilesClient
from src.osap.infrastructure.auth.service_token_provider import ClientCredentialsServiceTokenProvider
from src.osap.infrastructure.auth.token_authenticator import (
    JwksJwtAuthenticator,
    JwtAuthenticator,
)
from src.osap.infrastructure.cache import InMemoryCache
from src.osap.infrastructure.catalogs import IndexCatalogProvider, LocalCatalogProvider
from src.osap.infrastructure.catalogs.cpdl import CPDLCatalogProvider
from src.osap.infrastructure.catalogs.remote.remote_catalog_provider import RemoteCatalogProvider
from src.osap.infrastructure.catalogs.rism.rism_storage_catalog_provider import (
    RismStorageCatalogProvider,
)
from src.osap.infrastructure.dedup import DuplicateResolver
from src.osap.infrastructure.events import InMemoryEventBus
from src.osap.infrastructure.github import GitHubClient
from src.osap.infrastructure.jobs import InMemoryJobEngine
from src.osap.infrastructure.mediawiki import MediaWikiClient
from src.osap.infrastructure.merge import MergeEngine
from src.osap.infrastructure.metrics import InMemoryMetricsCollector
from src.osap.infrastructure.news.client import NewsClient
from src.osap.infrastructure.persistence.storage_vote_store import StorageVoteStore
from src.osap.infrastructure.providers.adapters.generic_provider_adapter import (
    ProviderDefinition,
    load_definition,
    load_definition_from_config,
)
from src.osap.infrastructure.providers.fetchers import (
    ArchiveOrgFetcher,
    GitHubFetcher,
    MediaWikiFetcher,
    MusicBrainzFetcher,
    MutopiaFetcher,
    OmrStorageFetcher,
    TheSessionFetcher,
    WikimediaFetcher,
    ZenodoFetcher,
)
from src.osap.infrastructure.rankings import DefaultRankingEngine
from src.osap.infrastructure.resolvers.canonical_resolver import CanonicalComposerResolver
from src.osap.infrastructure.resolvers.stub_resolvers import CPDLResolver, MusicBrainzResolver
from src.osap.infrastructure.resolvers.wikidata_resolver import WikidataIdentityResolver
from src.osap.infrastructure.resolvers.work_match import WorkComposerMatcher
from src.osap.infrastructure.state.op_store import build_op_store
from src.osap.infrastructure.storage.contribution_uploads import StorageContributionClient
from src.osap.infrastructure.storage.storage_composer_client import StorageComposerClient
from src.osap.infrastructure.storage.work_store import StorageWorkStore
from src.osap.infrastructure.support.admin_recognitions_client import (
    SupportAdminRecognitionsClient,
)
from src.osap.infrastructure.support.recognitions_client import (
    SupportRecognitionsClient,
)
from src.osap.infrastructure.user_profile import InMemoryUserProfileStore
from src.osap.ports.votes import IAuthenticator

DEFAULT_PROVIDER_ORDER = (
    "local_library",
    "openscore",
    "cpdl",
    "imslp",
    "openmusicrepository",
    "archive_org",
    "wikimedia",
    "thesession",
    "zenodo",
    "hymnary",
    "iiif",
)

_LOGGER = logging.getLogger("osap.wiring")
_DB_ERRORS = (pymysql.err.OperationalError, pymysql.err.ProgrammingError, KeyError, ValueError, TypeError)


_LOCAL_ROUTES = {
    "storage": "http://127.0.0.1:8000",
    "auth_token": "http://127.0.0.1:8200/oauth/token",
    # Raíz de osap-auth local: sus rutas ya llevan el prefijo /auth (AuthProxyClient
    # añade "/auth/..."). Poner aquí ".../auth" generaría "/auth/auth/..." → 404.
    "auth_base": "http://127.0.0.1:8200",
}
_REAL_ROUTES = {
    "storage": "https://storage.openmusicrepository.com",
    "auth_token": "https://auth.openmusicrepository.com/auth-api/oauth/token",
    "auth_base": "https://auth.openmusicrepository.com/auth-api",
}


def _routes(
    deployment: str, dev_mode: int, config: Configuration
) -> tuple[dict[str, str], bool]:
    """Decide las rutas (storage/auth) y si es solo lectura según entorno y dev_mode.

    storage/auth/app se comunican por HTTP y pueden estar en máquinas distintas: los
    valores de configuración (OSAP_STORAGE_BASE_URL / OSAP_AUTH_TOKEN_URL /
    OSAP_AUTH_BASE_URL, o `[osap]` en osap.toml) SIEMPRE vencen a los defaults.

    - deployment == "prod": sin override, usa los dominios públicos (o el VPS monólito
      si se configura 127.0.0.1); escribible.
    - deployment == "dev": dev_mode=0 → local (127.0.0.1); dev_mode=1 → real y SOLO lectura.
    """
    if deployment == "prod":
        base = dict(_REAL_ROUTES)
        read_only = False
    else:
        use_real = dev_mode == 1
        base = dict(_REAL_ROUTES if use_real else _LOCAL_ROUTES)
        read_only = use_real
    # Override por configuración (soporta máquinas distintas).
    if config.storage_base_url:
        base["storage"] = config.storage_base_url.rstrip("/")
    if config.auth_token_url:
        base["auth_token"] = config.auth_token_url
    if config.auth_base_url:
        base["auth_base"] = config.auth_base_url.rstrip("/")
    return base, read_only


def _provider_definition(
    store: Any,
    provider_id: str,
    fallback_path: Path,
    base_url: str | None = None,
) -> tuple[ProviderDefinition, bool]:
    """Carga la definición del proveedor desde la BD (dev); si no, desde YAML (prod).

    Returns:
        (definition, wired) donde `wired=True` significa que el proveedor está activo.
    """
    try:
        row = store.get_provider(provider_id)
        config = _config_from_provider_row(row) if row else None
        definition = (
            load_definition_from_config(provider_id, config) if config else load_definition(fallback_path)
        )
        wired = bool(row.get("wired")) if row else True
    except _DB_ERRORS:
        _LOGGER.warning("No se pudo cargar la definición de %s (BD/YAML); usando fallback", provider_id, exc_info=True)
        definition = load_definition(fallback_path)
        wired = True
    if base_url:
        from dataclasses import replace

        definition = replace(definition, base_url=base_url.rstrip("/"))
    return definition, wired


def _config_from_provider_row(row: dict[str, object]) -> dict[str, object] | None:
    """Reconstruye el config `{provider, endpoints, mapping, resources, transforms}` desde
    las columnas separadas de `providers` (cada YAML en su columna, sin duplicar datos)."""
    config_value = row.get("config")
    config = config_value if isinstance(config_value, dict) else {}
    provider_doc_raw = config.get("provider")
    if isinstance(provider_doc_raw, dict):
        provider_doc: dict[str, object] = provider_doc_raw
    else:
        provider_doc = {
            "id": str(row.get("provider_id") or ""),
            "name": str(row.get("name") or ""),
            "base_url": str(row.get("base_url")) if row.get("base_url") else None,
        }
    out: dict[str, object] = {"provider": provider_doc}
    for key in ("endpoints", "mapping", "resources", "transforms"):
        section = row.get(key)
        if isinstance(section, dict):
            out[key] = section
    # Mantén compatibilidad con el config monolítico si las columnas están vacías.
    if not any(isinstance(row.get(k), dict) for k in ("endpoints", "mapping", "resources", "transforms")):
        for key in ("endpoints", "mapping", "resources", "transforms"):
            if key not in out and key in config:
                out[key] = config[key]
    return out


def _mode(config: Configuration) -> str:
    """Modo efectivo del servicio, expuesto en `/api/v1/system/health`."""
    if config.deployment == "prod":
        return "prod"
    return "dev-real" if config.dev_mode == 1 else "dev-local"


def _assert_db_reachable(host: str, port: int) -> None:
    """Falla rápido si dev_mode=1 y el túnel SSH a la BD real no está abierto.

    Con `dev_mode=1` la BD operativa es la de producción, accesible solo por el túnel
    (`ssh -N -L 3307:127.0.0.1:3306 RemoteIA`). Sin él, el servicio arrancaría contra
    memoria/local y daría resultados incoherentes: mejor no arrancar y decirlo.
    """
    try:
        with socket.create_connection((host, port), timeout=2):
            return
    except OSError as exc:
        raise ConfigurationError(
            service="osap-api",
            message=(
                f"No hay conexión a la BD operativa en {host}:{port} ({exc}). "
                "Con dev_mode=1 la BD es la real (solo lectura por osap_ro) y se accede "
                "por túnel SSH. Abre el túnel y reintenta:\n"
                f"  ssh -N -L {port}:127.0.0.1:3306 RemoteIA"
            ),
        ) from exc


def _db_provider_metadata(container: Container) -> list[tuple[str, str, str | None, bool]]:
    try:
        store = build_op_store(**container.op_store_config())
        rows = store.list_providers()
        if not rows:
            return []
        out: list[tuple[str, str, str | None, bool]] = []
        for row in rows:
            out.append(
                (
                    str(row.get("provider_id") or ""),
                    str(row.get("name") or ""),
                    str(row.get("base_url")) if row.get("base_url") else None,
                    bool(row.get("wired")),
                )
            )
        return out
    except _DB_ERRORS:
        _LOGGER.warning("No se pudo listar la metadata de proveedores desde la BD operativa", exc_info=True)
        return []


def wire(container: Container, configuration: Configuration | None = None) -> Container:
    config = configuration or load_configuration()
    routes, storage_read_only = _routes(config.deployment, config.dev_mode, config)
    storage_base = routes["storage"]
    # `dev_auth_bypass` (solo dev): activo → storage local y escritura. Desactivado → las
    # rutas que decida `dev_mode` (0 local; 1 real y solo lectura) en `_routes`.
    if config.dev_auth_bypass:
        storage_base = "http://osap-storage"
        storage_read_only = False
    auth_token_url = routes["auth_token"]
    auth_base = routes["auth_base"]
    def _db_value(field: str) -> str:
        val = getattr(config, field, None)
        if val:
            return str(val)
        raise ConfigurationError(
            service="osap-api",
            message=f"Configuración requerida faltante: {field}. Defínala en osap.toml o por variable de entorno.",
        )

    db_config: dict[str, Any] = {
        "host": _db_value("osap_api_db_host"),
        "user": _db_value("osap_api_db_user"),
        "password": _db_value("osap_api_db_password"),
        "database": _db_value("osap_api_db_name"),
        "port": config.osap_api_db_port,
        # Solo lectura: osap_ro no tiene DDL, así que los stores no crean tablas.
        "read_only": storage_read_only,
    }
    if config.deployment != "prod" and config.dev_mode == 1:
        _assert_db_reachable(db_config["host"], db_config["port"])
    container.set_op_store_config(db_config)
    container.set_mode(_mode(config))

    github = GitHubClient(
        token=config.github_token,
        timeout=config.github_timeout,
        retries=config.github_retries,
        cache=InMemoryCache() if config.github_cache else None,
    )

    # All sources are plain ICatalogProvider implementations. Level 1 providers are
    # fully described by their definition (leída de la BD operativa en dev, de los
    # YAML en prod). Level 2 providers añaden un fetcher (MediaWiki, GitHub) que
    # devuelve JSON normalizado por el mismo mapping.
    providers_root = Path(__file__).resolve().parents[3] / "providers"
    op_store = build_op_store(**db_config)
    service_token_provider = ClientCredentialsServiceTokenProvider(
        client_id=config.service_client_id or "osap-api",
        client_secret=config.service_client_secret or "",
        token_url=auth_token_url,
    )
    imslp_def, imslp_wired = _provider_definition(op_store, "imslp", providers_root / "imslp")
    if imslp_wired:
        container.register_catalog_provider(
            RemoteCatalogProvider(
                definition=imslp_def,
                fetcher=MediaWikiFetcher(MediaWikiClient(verify=config.imslp_verify_ssl)),
            )
        )
    openscore_def, openscore_wired = _provider_definition(op_store, "openscore", providers_root / "openscore")
    if openscore_wired:
        container.register_catalog_provider(
            RemoteCatalogProvider(
                definition=openscore_def,
                fetcher=GitHubFetcher(github, config.openscore_repos),
            )
        )
    omr_def, omr_wired = _provider_definition(op_store, "omr", providers_root / "omr", base_url=storage_base)
    if omr_wired:
        container.register_catalog_provider(
            RemoteCatalogProvider(
                definition=omr_def,
                base_url=storage_base,
                fetcher=OmrStorageFetcher(base_url=storage_base, token_provider=service_token_provider),
            )
        )
    mutopia_def, mutopia_wired = _provider_definition(op_store, "mutopia", providers_root / "mutopia")
    if mutopia_wired:
        container.register_catalog_provider(
            RemoteCatalogProvider(
                definition=mutopia_def,
                fetcher=MutopiaFetcher(),
            )
        )
    musicbrainz_def, musicbrainz_wired = _provider_definition(
        op_store, "musicbrainz", providers_root / "musicbrainz"
    )
    if musicbrainz_wired:
        container.register_catalog_provider(
            RemoteCatalogProvider(
                definition=musicbrainz_def,
                fetcher=MusicBrainzFetcher(),
            )
        )
    rism_def, rism_wired = _provider_definition(op_store, "rism", providers_root / "rism")
    if rism_wired:
        # RISM se lee del **corpus local de osap-storage** (`/api/search?corpus=rism`):
        # la búsqueda la hace storage en su índice; osap-api no consulta opac.rism.info.
        container.register_catalog_provider(
            RismStorageCatalogProvider(
                base_url=storage_base,
                token_provider=(
                    None
                    if container.dev_auth_bypass()
                    else lambda: service_token_provider.token(("storage:read",))
                ),
            )
        )
    # --- New providers (Hymnary, IIIF, Zenodo) ---
    hymnary_def, hymnary_wired = _provider_definition(op_store, "hymnary", providers_root / "hymnary")
    if hymnary_wired:
        container.register_catalog_provider(
            RemoteCatalogProvider(
                definition=hymnary_def,
            )
        )
    iiif_def, iiif_wired = _provider_definition(op_store, "iiif", providers_root / "iiif")
    if iiif_wired:
        container.register_catalog_provider(
            RemoteCatalogProvider(
                definition=iiif_def,
            )
        )
    zenodo_def, zenodo_wired = _provider_definition(op_store, "zenodo", providers_root / "zenodo")
    if zenodo_wired:
        container.register_catalog_provider(
            RemoteCatalogProvider(
                definition=zenodo_def,
                fetcher=ZenodoFetcher(),
            )
        )
    archive_org_def, archive_org_wired = _provider_definition(
        op_store, "archive_org", providers_root / "archive_org"
    )
    if archive_org_wired:
        container.register_catalog_provider(
            RemoteCatalogProvider(
                definition=archive_org_def,
                fetcher=ArchiveOrgFetcher(),
            )
        )
    wikimedia_def, wikimedia_wired = _provider_definition(
        op_store, "wikimedia", providers_root / "wikimedia"
    )
    if wikimedia_wired:
        container.register_catalog_provider(
            RemoteCatalogProvider(
                definition=wikimedia_def,
                fetcher=WikimediaFetcher(),
            )
        )
    thesession_def, thesession_wired = _provider_definition(
        op_store, "thesession", providers_root / "thesession"
    )
    if thesession_wired:
        container.register_catalog_provider(
            RemoteCatalogProvider(
                definition=thesession_def,
                fetcher=TheSessionFetcher(),
            )
        )
    # CPDL: catálogo independiente sobre el corpus de páginas de osap-storage.
    # Se registra cuando cpdl.wired = 1 en la BD operativa (patrón de los demás
    # providers). Su search() consulta /api/v1/cpdl/search y filtra por voicing.
    try:
        cpdl_wired = any(
            bool(r.get("wired"))
            for r in op_store.list_providers()
            if str(r.get("provider_id") or "") == "cpdl"
        )
    except _DB_ERRORS:
        _LOGGER.warning("Sin BD operativa no se activa CPDL", exc_info=True)
        cpdl_wired = False
    if cpdl_wired:
        # Base del corpus CPDL: permite apuntar a otra instancia de osap-storage
        # (OSAP_STORAGE_BASE_URL) sin depender de la ruta por defecto.
        cpdl_base = (
            str(config.storage_base_url).rstrip("/")
            if getattr(config, "storage_base_url", None)
            else storage_base
        )
        container.register_catalog_provider(
            CPDLCatalogProvider(
                base_url=cpdl_base,
                # En dev-bypass el storage web no valida tokens (patrón de storage_web);
                # en producción se pide token de servicio con scope storage:read.
                token_provider=(
                    None
                    if container.dev_auth_bypass()
                    else lambda: service_token_provider.token(("storage:read",))
                ),
            )
        )
    container.register_catalog_provider(LocalCatalogProvider(Path(config.library_root)))
    # Índice local (búsqueda híbrida): responde primero desde index_works/index_representations.
    # Los providers indexados se omiten en vivo; RISM/openscore/local se consultan en vivo.
    container.register_catalog_provider(
        IndexCatalogProvider(
            host=db_config["host"],
            user=db_config["user"],
            password=db_config["password"],
            database=db_config["database"],
            port=db_config["port"],
            name="index",
            storage_database=config.storage_db_name or "osap_storage",
        )
    )

    # Register metadata of EVERY declared provider (wired or not) so Discover/Sources
    # can list them all. `wired` tells whether the provider is registered as active.
    active_ids = {p.provider_id.value for p in container.catalog_manager().providers()}
    defined: list[tuple[str, str, str, bool]] = []
    db_providers = _db_provider_metadata(container)
    if db_providers:
        for provider_id, name, base_url, wired in db_providers:
            defined.append((provider_id, name, base_url or "", wired))
    else:
        for child in sorted(providers_root.iterdir()):
            if child.is_dir() and (child / "provider.yaml").exists():
                try:
                    d = load_definition(child)
                except Exception:
                    continue
                defined.append((d.id, d.name, d.base_url, d.id in active_ids))
    container.set_defined_providers(tuple(defined))

    container.register_library(LocalLibrary(Path(config.library_root)))
    container.register_exporter(MusicXmlExporter())

    container.set_ranking_engine(DefaultRankingEngine())
    container.set_ranking_config(RankingConfig(provider_order=DEFAULT_PROVIDER_ORDER))
    container.set_validator(BasicValidator())

    event_bus = InMemoryEventBus()
    metrics = InMemoryMetricsCollector()
    container.set_platform(event_bus, metrics)
    container.set_cache(InMemoryCache())
    container.set_user_profile_store(InMemoryUserProfileStore())
    container.set_job_engine(InMemoryJobEngine(event_bus))
    container.set_duplicate_resolver(DuplicateResolver())
    container.set_merge_engine(MergeEngine())

    # --- registro/verificación de usuario (proxy público a osap-auth) ---------
    auth_proxy = AuthProxyClient(base_url=auth_base)
    container.set_auth_proxy(auth_proxy)
    oidc_client = OidcRpClient(
        issuer=config.oidc_issuer,
        client_id=config.oidc_client_id,
        client_secret=config.oidc_client_secret,
        redirect_uri=config.oidc_redirect_uri,
        spa_origin=config.oidc_spa_origin,
        scope=config.oidc_scope,
    )
    container.set_oidc_client(oidc_client)

    # --- votes & statistics (v1) --------------------------------------------
    # Los votos y las estadísticas viven en osap-storage (no en una BD de osap-api).
    # osap-api se autentica frente a storage con identidad de servicio (least privilege).
    vote_store = StorageVoteStore(base_url=storage_base, token_provider=service_token_provider)
    work_store = StorageWorkStore(base_url=storage_base, token_provider=service_token_provider)
    authenticator = _build_authenticator(config)
    votes_service = VotesService(vote_store, work_store, authenticator)
    container.set_vote_store(vote_store)
    container.set_work_store(work_store)
    container.set_authenticator(authenticator)
    container.set_votes(votes_service)

    # --- compositores (consulta pública + fusión admin) ----------------------
    # Consulta usa el service client normal (storage:read). La fusión usa un service client
    # administrativo separado (storage:admin) — osap-api NO recibe storage:admin por defecto.
    target = (
        "local"
        if storage_base.startswith(("http://127.", "http://localhost", "http://osap-storage"))
        else "remote"
    )
    container.set_storage_info(target, storage_read_only)
    container.set_dev_auth_bypass(config.dev_auth_bypass)
    container.set_storage_web_base("http://osap-storage" if config.dev_auth_bypass else config.storage_web_base)
    container.set_support_web_base(config.support_web_base)
    container.set_ads_config(
        config.ads_base_url,
        config.ads_service_token,
        config.ads_timeout_seconds,
        config.ads_web_base,
    )
    container.set_chorus_config(config.chorus_api_base or "http://127.0.0.1:9600")
    container.set_news_client(
        NewsClient(
            base_url=config.news_api_base or "http://127.0.0.1:8401",
            token=config.news_api_token,
            timeout=config.news_timeout_seconds,
        )
    )
    composer_client = StorageComposerClient(
        base_url=storage_base,
        token_provider=service_token_provider,
        admin_token_provider=ClientCredentialsServiceTokenProvider(
            client_id=config.admin_client_id or "osap-composer-admin-service",
            client_secret=config.admin_client_secret or "",
            token_url=auth_token_url,
        ),
    )
    composers_service = ComposersService(composer_client, authenticator, read_only=storage_read_only)
    container.set_composers(composers_service)

    # Aportaciones: resolución representación→work_id (storage:admin) y upload (storage:write).
    container.set_storage_contributions(
        StorageContributionClient(
            base_url=storage_base,
            write_token_provider=service_token_provider,
            admin_token_provider=ClientCredentialsServiceTokenProvider(
                client_id=config.admin_client_id or "osap-composer-admin-service",
                client_secret=config.admin_client_secret or "",
                token_url=auth_token_url,
            ),
        )
    )

    # Consumir user.deleted (osap-auth): anonimiza votos y conserva el agregado.
    def _on_user_deleted(event: Event) -> None:
        votes_service.handle_user_deleted(str(event.payload.get("user_id")))

    event_bus.subscribe("user.deleted", _on_user_deleted)

    # --- resolución de identidad de compositor (v1) --------------------------
    # Fase obra: reutiliza WorkResolutionEngine (catálogos existentes) para encontrar
    # la obra y extraer sus compositores. Fase identidad: canonical es funcional;
    # CPDL/MusicBrainz/Wikidata son stubs desactivados hasta disponer de fuente.
    container.set_composer_work_matcher(WorkComposerMatcher(container.work_resolution_engine()).match)
    container.register_composer_resolver(CanonicalComposerResolver())
    container.register_composer_resolver(CPDLResolver())
    container.register_composer_resolver(MusicBrainzResolver())
    container.register_composer_resolver(WikidataIdentityResolver())

    # --- colaboradores públicos (fachada: support reconoce + auth consiente) ---
    # Support sigue siendo la fuente de verdad de los reconocimientos (lectura M2M de los
    # activos del proyecto) y auth la del consentimiento de cuenta. osap-api no replica
    # reglas: compone, publica solo con `nickname_public_consent` y oculta el user_id.
    container.set_collaborators(
        ComposePublicCollaboratorsUseCase(
            recognitions=SupportRecognitionsClient(
                base_url=config.support_base_url or "http://127.0.0.1:8300",
                token_provider=ClientCredentialsServiceTokenProvider(
                    client_id=config.service_client_id or "osap-api",
                    client_secret=config.service_client_secret or "",
                    token_url=auth_token_url,
                    audience="osap-support",
                ),
            ),
            profiles=PublicProfilesClient(
                base_url=auth_base,
                token_provider=ClientCredentialsServiceTokenProvider(
                    client_id=config.service_client_id or "osap-api",
                    client_secret=config.service_client_secret or "",
                    token_url=auth_token_url,
                    audience="osap-auth",
                ),
            ),
        )
    )

    # Admin de reconocimientos: cliente M2M separado, limitado a support:admin.
    # No reutilizar el cliente general de API (api:read / storage scopes).
    container.set_support_admin_recognitions(
        SupportAdminRecognitionsClient(
            base_url=config.support_base_url or "http://127.0.0.1:8300",
            token_provider=ClientCredentialsServiceTokenProvider(
                client_id=config.support_admin_client_id or "",
                client_secret=config.support_admin_client_secret or "",
                token_url=auth_token_url,
                audience="osap-support",
            ),
        )
    )

    return container


def _build_authenticator(config: Configuration) -> IAuthenticator:
    """Autenticador de access tokens.

    Con JWKS configurado (prod) valida firma RS256 y claims. Sin él, solo se permite el
    decodificador de desarrollo cuando NO estamos en producción; en producción se falla el
    arranque para no confiar nunca en un token sin verificar (W1).
    """
    if config.oidc_jwks_url and config.oidc_audience and (config.oidc_token_issuer or config.oidc_issuer):
        return JwksJwtAuthenticator(
            jwks_url=config.oidc_jwks_url,
            issuer=config.oidc_token_issuer or config.oidc_issuer or "",
            audience=config.oidc_audience,
        )
    if os.environ.get("OSAP_ENV", "").strip().lower() == "production":
        raise ConfigurationError(
            service="osap-api",
            message=(
                "osap-api: verificación JWT obligatoria en producción "
                "(oidc.jwks_url / oidc.token_issuer / oidc.audience)"
            ),
        )
    return JwtAuthenticator()
