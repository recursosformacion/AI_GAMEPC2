# Documentación histórica archivada (`docs/OLD/`)

**Estado:** ARCHIVO HISTÓRICO. Nada de esta carpeta describe el comportamiento vigente ni es guía operativa.

Aquí se conserva la documentación superada del repositorio para trazabilidad. La documentación vigente está en el [índice general](../README.md) y en el [índice de OSAP](../osap/README.md). El código, las migraciones y las pruebas desplegadas son la evidencia primaria.

## Contenido

- [`v1/`](v1/): documentación de la generación V1 (API, arquitectura, datasets, frontend, jobs, pipeline, calidad, RFC/UI) y documentos `*-v1` del catálogo raíz (administración, autenticación, configuración retirada, identidad, login, obras de usuario, votos, valoración, etc.).
- [`v2/`](v2/): libro de arquitectura V2.2 y diseños de la generación V2 (dedupe, evidencia, jobs, ranking, search engine, matcher, etc.).
- [`v3/`](v3/): diseños de la generación V3 (API, OpenAPI, descubrimiento de fuentes, cliente web, UX) y documentos de esa línea.
- [`legacy/`](legacy/): investigaciones, snapshots y planes obsoletos (snapshot de BD, `architecture.md`, `prod-ssr-plan.md`, `pending.md`, `schema-changes.md`, `session-state.md`, propuesta OMR en HTML, catálogo de orígenes 1.3, etc.).
- [`audits/`](audits/): auditorías puntuales cerradas, verificaciones de release, lanzamiento a producción, code audit y validaciones históricas.

## Uso y precauciones

1. Un documento archivado puede contener rutas, tablas, IDs, versiones o configuraciones que ya no existen.
2. No ejecutar comandos, migraciones ni despliegues copiados de esta carpeta sin contrastarlos con el código actual y la documentación vigente.
3. No tomar decisiones de producción basadas solo en auditorías históricas: sus hallazgos deben revalidarse.
4. Algunos archivos pueden mencionar valores de configuración antiguos. No hay secretos ni credenciales válidas en esta carpeta; si se detectara alguno, debe rotarse y retirarse.
