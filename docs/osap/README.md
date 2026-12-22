# Índice de documentación de OSAP API

**Revisión:** 2026-12-22.  
**Repositorio:** recursosformacion/AI_GAMEPC2 (OSAP API y cliente web).  
**Estado:** índice de trabajo. Los documentos marcados como PLAN, AUDITORÍA o HISTÓRICO no describen necesariamente producción.

> La documentación histórica y obsoleta ya no se mezcla con la vigente: está archivada en [`docs/OLD/`](../OLD/README.md), con subcarpetas por generación (`v1/`, `v2/`, `v3/`), legado (`legacy/`) y auditorías (`audits/`).

## 1. Imprescindible (operación y desarrollo)

| Documento | Uso | Estado |
|---|---|---|
| [Entorno de desarrollo](dev-environment.md) | Apache/XAMPP, build SPA + SSR, Node 3000, uvicorn y servicios locales | VIGENTE |
| [Versionado](versioning.md) | Clasificación A/B/C, coherencia de versiones y reglas de publicación | VIGENTE |
| [Scripts](scripts.md) | Inventario y precauciones de todos los scripts de `script/` (sin `oneoff/`) | VIGENTE |
| [Arquitectura actual](current-architecture.md) | Arquitectura implementada de la línea 6.x y límites de servicios | VIGENTE |
| [Mapa de rutas API](api-route-map.md) | Routers, familias de endpoints, aliases SEO y rutas públicas | VIGENTE |
| [Configuración actual](configuration-current.md) | Loader, precedencia, OIDC, M2M e integraciones | VIGENTE |
| [Base de datos actual](database-current.md) | Propiedad de datos y exportación de inventario en solo lectura | VIGENTE, inventario pendiente |
| [Matriz M2M](m2m-service-matrix.md) | Clientes, audiencias y scopes entre servicios | VIGENTE con configuración a verificar en producción |
| [Contrato de autenticación](authentication-contract.md) | Identidad, sesión, tokens y delegación | VIGENTE |
| [Contrato de handoff](handoff-contract.md) | Reglas de handoff administrativo entre OSAP y paneles | VIGENTE |
| [Checklist de despliegue de auth](deployment-auth-checklist.md) | Comprobaciones previas al despliegue de autenticación | VIGENTE |
| [Mantenimiento](maintenance.md) | Activación, modo 503 y revisión | VIGENTE |
| [Checklist de verificación manual](manual-verification-checklist.md) | Pruebas de cuenta y operaciones internas con límites de escritura | VIGENTE |
| [Pendientes 2026-12-22](pendientes-2026-12-22.md) | Estado de las mejoras OMR y checklist de despliegue pendiente | VIGENTE |

## 2. OMR y MusicXML

| Documento | Uso | Estado |
|---|---|---|
| [Integración Web OMR ↔ `osap-omr` ↔ MuseEncore](omr-web-integration.md) | Taller OMR: conversión, carga directa MusicXML, revisor en 4 capas, comparador/corrector, ensayo FluidSynth + Verovio, MP4/ZIP y aportación | VIGENTE |
| [Validación MusicXML](musicxml-validation.md) | Qué detecta el validador y sus límites | VIGENTE |
| [Validación del pipeline de partituras](score-pipeline-validation.md) | Trazabilidad y validación de adquisición de partituras | VIGENTE |
| [Resolución de compositor](composer-resolution.md) | Identidad de compositor y reglas de resolución | VIGENTE |

## 3. Búsqueda, catálogo y enriquecimiento

| Documento | Uso | Estado |
|---|---|---|
| [Plan de enriquecimiento de fichas](plan-enriquecimiento.md) | Estado y siguiente paso técnico de personas y obras | VIGENTE |
| [Enriquecimiento multifuente](enriquecimiento-multifuente.md) | Conector Wikidata, staging, CLI e IIIF | VIGENTE (fases 2-5 propuestas) |
| [Evolución del índice de búsqueda](search-index-evolution.md) | Diseño del índice local de obras | VIGENTE |
| [Personas: limpieza y re-enlace OMR](persons-cleaning-and-omr-relink.md) | Reglas de limpieza de personas y re-enlace | DISEÑO |
| [Mapeo persons nueva BD](persons-newdb-mapping.md) | Adaptación de `persons` / roles a Storage v2 | DISEÑO |
| [Capa Provider v1.3](providers-layer.md) | Arquitectura declarativa de proveedores | SNAPSHOT HISTÓRICO (contrastar con código) |
| [Modelo canónico de ensembles](ensemble-canonical-model.md) | Formaciones vocales y su uso en representaciones | PROPUESTA |
| [Resolución de obras](works-resolution.md) | Resolución en lote de obras | PROPUESTA |
| [Contratos de resolución v1](resolution-contracts-v1.md) | HTTP + esquema SQL de resolución | DISEÑO |
| [Resolution Store v1](resolution-store-v1.md) | Modelo de datos y persistencia de resolución | DISEÑO |
| [Contrato de revisión de atribuciones](work-attribution-review-contract.md) | Revisión humana de atribuciones e identidades | VIGENTE / cerrado |
| [Analítica de uso](usage-analytics-design.md) | Diseño de estadísticas de uso y proveedores | DISEÑO + F-A implementada |

## 4. Servicios e integraciones

| Documento | Uso | Estado |
|---|---|---|
| [Integración publicitaria](../ads-integration.md) | Fachada API, AdSlot, fallback y click-through | VIGENTE (producción a verificar) |
| [Noticias](news-integration.md) | Integración con `ai_noticias` | VIGENTE |
| [Boletín de noticias](news-digest.md) | Librería y cron del boletín | VIGENTE |
| [Los Amigos](amigos.md) | Grupos, autorizaciones, agenda y artículos | VIGENTE |
| [Separación OSAP–Chorus](chorus-separation.md) | Frontera arquitectónica entre OSAP y Chorus | VIGENTE (en preparación) |
| [Licencias y retirada](licensing-and-takedown.md) | Licencias, alojamiento y takedown | VIGENTE |
| [Patrocinadores](sponsors.md) | Espacios para anunciantes | VIGENTE |
| [Separación Support](support-architecture-separation.md) | Diseño histórico de separación y Support | HISTÓRICO |
| [Arquitectura Support](osap-support-architecture.md) | Propuesta previa a la implementación | HISTÓRICO |
| [Decisiones Support](support-decisions.md) | ADR de dominio e implementación | ADR HISTÓRICO |
| [Frontera frontend Support v1](support-frontend-boundary-v1.md) | Diseño previo a la extracción | HISTÓRICO |
| [Diseño de reconocimientos Support](osap-support-recognitions-design.md) | Reconocimientos y contribuciones (ADR-015-017) | DISEÑO |
| [Ecosistema de apoyo](support-ecosystem-architecture.md) | Análisis de sistema común de apoyo | ANÁLISIS |
| [Suscripciones y comunidad](support-membership-architecture.md) | Análisis de sostenibilidad | ANÁLISIS |
| [Fase 1 Support](support-phase1-support-page.md) | Preparación de comunidad | ANÁLISIS |
| [Plan técnico Support](support-tech-plan.md) | Plan histórico previo a la implementación | HISTÓRICO |
| [AI recoge YouTube](ai-recogeyoutube-integration-study.md) | Estudio inicial de integración YouTube | ESTUDIO |
| [Aportaciones: migración](contributions-migration.md) | Migración de esquema de aportaciones (preparada, no ejecutada) | PLAN |
| [Recursos aportados: diseño](contributions-resources-design.md) | Diseño de recursos de usuario | PROPUESTA |
| [Organización post-subvención](organizacion-post-subvencion.md) | Backlog pendiente de financiación | PLAN |

## 5. Modelo V6 (planificación)

Los documentos V6 describen la remodelación Work → Resource → File. No deben utilizarse para interpretar el esquema actual como si la migración ya estuviera ejecutada.

- [Modelo Work–Resource–File](v6-work-resource-model.md) — PLAN.
- [Matriz de consumidores de Work](v6-work-field-consumer-matrix.md) — auditoría documental/propuesta.
- [Contrato DTO e identidad](v6-work-dto-identity-contract.md) — propuesta no congelada.
- [Espacio personal y aportaciones](v6-user-workspace-contributions.md) — especificación.
- [Integración Storage e índice](v6-storage-integration-index.md) — especificación.
- [Feed del índice](v6-index-feed.md) — especificación.
- [Retirada de StorageLocations](v6-storage-locations-removal.md) — decisión V6.
- [Auditoría de identidad y materiales](v6-api-material-identity-audit.md) — auditoría a contrastar.

## 6. Decisiones de arquitectura (ADR) e incidentes

- Carpeta `adr/`: registros de decisión de arquitectura, de [ADR-0000](adr/0000-project-objective.md) a [ADR-0037](adr/0037-web-maintenance-and-analytics.md). Una ADR registra una decisión en su contexto temporal; comprobar si ha sido sustituida por otra posterior.
- Carpeta `incidents/`: informes de incidentes con fecha; válidos para el episodio descrito, no como diagnóstico actual (p. ej. [SSR 2026-10-22](incidents/2026-10-22-ssr-regression.md)).

## 7. Documentación histórica y archivada

Todo el material superado se conserva en [`docs/OLD/`](../OLD/README.md):

- [`v1/`](../OLD/v1/): documentación de la generación V1 (API, arquitectura, datasets, frontend, jobs, pipeline, calidad, RFC/UI, y documentos `*-v1`).
- [`v2/`](../OLD/v2/): libro de arquitectura V2.2 y diseños de la generación V2.
- [`v3/`](../OLD/v3/): diseños de la generación V3.
- [`legacy/`](../OLD/legacy/): investigaciones y documentos obsoletos (snapshots de BD, planes antiguos, sesiones, prompts).
- [`audits/`](../OLD/audits/): auditorías, verificaciones de release, lanzamiento a producción y code audit históricos.

## 8. Manual público y otros documentos

- [Manual de usuario](../../web/public/manual/es/index.html): el castellano es el texto maestro; las traducciones se revisan después de cerrar el español.
- [Índice general de documentación](../README.md).

## 9. Regla de actualización

Cuando cambie una funcionalidad:

1. actualizar pruebas y contrato de API;
2. actualizar este índice si cambia el estado o la ubicación de la documentación;
3. actualizar la guía española si afecta al usuario;
4. revisar las traducciones después de cerrar el castellano;
5. registrar fecha, versión, evidencia y estado de verificación.
