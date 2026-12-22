# Documentación de OSAP API

Esta carpeta reúne la documentación de referencia del repositorio OSAP API (AI_GAMEPC2): arquitectura implementada, contratos HTTP, integración con servicios, desarrollo, operación, auditorías y planificación de cambios.

La web pública de OpenMusicRepository es https://app.openmusicrepository.com/.

## Cómo interpretar los documentos

Cada documento indica su estado y fecha de revisión:

- **VIGENTE**: describe el comportamiento implementado y contrastado con código o pruebas.
- **PLAN**: diseño futuro todavía no implementado.
- **AUDITORÍA**: análisis de una versión o recorrido concreto; sus hallazgos no se presumen vigentes sin revalidarlos.
- **HISTÓRICO**: conserva decisiones o diseños anteriores; no debe utilizarse como guía operativa actual.

El código, las migraciones y las pruebas de la versión desplegada son la evidencia primaria. Una descripción de arquitectura o una plantilla de configuración no demuestra por sí sola que producción esté configurada de ese modo.

## Índice por tema

### Empezar aquí

- [Índice de documentación de OSAP](osap/README.md) — índice detallado por área y estado.
- [Entorno de desarrollo](osap/dev-environment.md) — Apache/XAMPP, SPA + SSR, Node, uvicorn y servicios locales.
- [Versionado](osap/versioning.md) — clasificación A/B/C y reglas de entrega.
- [Scripts](osap/scripts.md) — inventario y precauciones de todos los scripts de `script/`.

### Arquitectura, API y seguridad

- [Arquitectura actual 6.x](osap/current-architecture.md) — arquitectura implementada y límites de los servicios.
- [Mapa de rutas API](osap/api-route-map.md) — routers, familias de endpoints y rutas SEO.
- [Configuración actual](osap/configuration-current.md) — precedencia, OIDC, M2M e integraciones.
- [Base de datos actual](osap/database-current.md) — propiedad de datos y exportación de esquema en solo lectura.
- [Contrato de autenticación](osap/authentication-contract.md) — identidad, sesión y tokens.
- [Contrato de handoff](osap/handoff-contract.md) — handoff administrativo entre OSAP y paneles.
- [Matriz M2M](osap/m2m-service-matrix.md) — autenticación entre API, Auth, Storage y Support.
- [Checklist de despliegue de auth](osap/deployment-auth-checklist.md) — verificación previa al despliegue.
- [Norma de red entre aplicaciones](network-norm-v1.md) — regla de transporte entre aplicaciones OSAP.

### Producto, integraciones y operación

- [Integración publicitaria](ads-integration.md) — fachada, AdSlot, fallback y ruta de clic.
- [Integración Web OMR ↔ `osap-omr` ↔ MuseEncore](osap/omr-web-integration.md) — taller OMR, revisor musical, comparador, ensayo y vídeo.
- [Validación MusicXML](osap/musicxml-validation.md) — alcance y límites del validador.
- [Noticias](osap/news-integration.md) — integración con `ai_noticias`.
- [Boletín de noticias](osap/news-digest.md) — librería y cron del boletín.
- [Los Amigos](osap/amigos.md) — grupos, autorizaciones, agenda y artículos.
- [Patrocinadores](osap/sponsors.md) — espacios para anunciantes.
- [Licencias y retirada](osap/licensing-and-takedown.md) — licencias, alojamiento y takedown.
- [Mantenimiento](osap/maintenance.md) — modo 503, revisión y despliegue coordinado.
- [Checklist de verificación manual](osap/manual-verification-checklist.md) — pruebas de cuenta y operaciones internas.
- [Pendientes 2026-12-22](osap/pendientes-2026-12-22.md) — mejoras OMR y despliegue pendiente.
- [Manual de usuario](manual/README.md) — versión maestra en castellano en `web/public/manual/es/`.

### Chorus (producto independiente)

- [Producto Chorus](chorus-product.md) — definición de producto.
- [Visión y arquitectura Chorus](chorus-vision.md) — visión original e implementación.
- [Web Chorus](chorus-web.md) — estado real y vertical slice web.
- [Separación OSAP–Chorus](osap/chorus-separation.md) — frontera arquitectónica vigente en OSAP.
- [Frontera Chorus (raíz)](chorus-separation.md) — contexto de producto.

### Planificación y diseño

- [Plan de enriquecimiento de fichas](osap/plan-enriquecimiento.md) — estado y siguiente paso técnico.
- [Enriquecimiento multifuente](osap/enriquecimiento-multifuente.md) — conector Wikidata, staging, CLI e IIIF.
- [Evolución del índice de búsqueda](osap/search-index-evolution.md) — diseño del índice local de obras.
- [Capa Provider v1.3](osap/providers-layer.md) — snapshot histórico de proveedores; contrastar con código.
- [Modelo V6 Work–Resource–File](osap/v6-work-resource-model.md) — PLAN, no describe el esquema desplegado.
- [Auditoría de identidad y materiales V6](osap/v6-api-material-identity-audit.md) — AUDITORÍA a contrastar con la implementación actual.
- [Documentación de planificación completa](osap/README.md) — V6, Support, resoluciones, analítica y propuestas.

### Histórico y auditorías archivadas

- [Archivo histórico `docs/OLD/`](OLD/README.md) — explicación y estructura del material no vigente.
- [`docs/OLD/v1/`](OLD/v1/) — documentación de la generación V1.
- [`docs/OLD/v2/`](OLD/v2/) — documentación de la generación V2.
- [`docs/OLD/v3/`](OLD/v3/) — documentación de la generación V3.
- [`docs/OLD/legacy/`](OLD/legacy/) — investigaciones, snapshots y planes obsoletos.
- [`docs/OLD/audits/`](OLD/audits/) — auditorías, verificaciones y lanzamientos históricos.

## Límites entre repositorios

- Este repositorio documenta la aplicación web, la API y su coordinación con los servicios.
- Auth, Storage y Support mantienen sus contratos internos, migraciones, configuración y runbooks en sus propios repositorios. Aquí se documentan las integraciones y los contratos que consume OSAP API; no se duplican manuales internos completos.
- Chorus es un producto y repositorio independiente. Su documentación y su despliegue no forman parte de la documentación operativa de OSAP API.
- OMR es el repositorio musical visible para el usuario. Los datos integrados se consultan a través de OMR; el usuario no necesita configurar repositorios internos separados.

## Reglas de mantenimiento

1. No presentar propuestas, auditorías antiguas ni ejemplos como comportamiento vigente.
2. No documentar secretos, contraseñas, tokens reales ni datos personales.
3. Cada cambio de endpoint debe actualizar el contrato, los ejemplos y las pruebas afectadas.
4. Cada cambio de interfaz debe actualizar primero el manual español y después las traducciones.
5. Los procedimientos de producción deben distinguir explícitamente lectura, escritura, backup, migración, despliegue y rollback.
6. Al superar un documento, moverlo con `git mv` a `docs/OLD/` en la subcarpeta correspondiente y actualizar los índices.
