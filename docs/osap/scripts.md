# Scripts de OSAP API

**Estado:** VIGENTE, inventario contrastado con [script/README.md](../../script/README.md).  
**Revisión:** 2026-11-24.

La fuente de verdad para saber qué scripts existen y cuáles son estables es `script/README.md`. Este documento explica su función y las precauciones operativas. No ejecutar un script solo porque aparezca en un informe histórico.

## 1. Clasificación

- **Estables / operativos:** forman parte de la aplicación, de un timer, del despliegue o de una operación recurrente. Deben tener documentación y pruebas cuando corresponda.
- **One-off:** análisis, experimentos, trazas y backfills históricos. No forman parte del ciclo normal y no deben ejecutarse automáticamente en producción.

El contenido de `script/oneoff/` es histórico. Antes de reutilizar una herramienta de esa carpeta hay que revisar su código, dependencias, alcance y destino de datos.

## 2. Índice de búsqueda

| Script | Función | Precaución |
|---|---|---|
| `index_works.py` | Construye/actualiza obras y representaciones del índice local | Puede modificar datos del índice |
| `sync_index.py` | Sincronización incremental (al finalizar refresca `catalog_public_stats` en `app_config`) | Verificar origen, rango y destino antes de ejecutarlo |
| `refresh_catalog_stats.py` | Recalcula y guarda en `osap_api.app_config` (`catalog_public_stats`) las cifras públicas de obras y compositores | Seguro (solo actualiza 1 fila de `app_config`); uso: `python script/refresh_catalog_stats.py` |
| `sync_open_works_metadata_to_index.py` | Propaga `instrumentation`, `year` y `person_id`/`composer_name` recién enriquecidos de `osap_storage` a `osap_api.index_works` (solo campos vacíos, sin tocar IDs ni slugs) | Seguro e idempotente; uso: `python script/sync_open_works_metadata_to_index.py` |
| `sync_dalitio_primary_sources.py` | Incorpora `https://music.dalitio.de/` como fuente primaria (`provider='dalitio'`, `quality=100`) en las obras de Christoph Dalitz y enlaza su web oficial en `osap_storage.persons` | Seguro e idempotente; uso: `python script/sync_dalitio_primary_sources.py --dry-run` / `--apply` |
| `merge_index_duplicates.py` | Fusiona obras duplicadas seguras en `osap_api.index_works` (mismo `person_id` + `title_key` limpio sin autor incrustado + sin conflicto de catálogo/número), mueve sus representaciones y registra cada ID absorbido en `legacy_index_map` para 301 automático | Ejecutar siempre `--dry-run` antes de `--apply`; uso: `python script/merge_index_duplicates.py --dry-run` / `--apply` |
| `rebuild_index_safe.py` | Rebuild en shadow y merge, conservando IDs y public_id | Revisar backup, métricas y mapa de IDs antes del corte |
| `rebuild_index.py` | Upsert del índice; `--full` exige `--allow-id-change` | No usar `--full` sin plan explícito de IDs, aliases y redirects |
| `weekly_novelties.py` | Rutina de novedades y reindexado seguro | Verificar timer y última ejecución |
| `migrate_index_schema.py` | DDL idempotente del esquema del índice | Es una operación de esquema; revisar migraciones aplicadas primero |
| `finalize_index_identity.py`, `resolve_index_composers.py` | Normalización y resolución de identidad | Validar muestra, duplicados y relaciones antes de aceptar cambios |
| `audit_index_associations.py` | Diagnóstico SQL de solo lectura de títulos/números incompatibles | Requiere confirmar la BD; bloquea producción salvo autorización explícita |
| `repair_index_split_pieltain.py` | Split dirigido No.1/No.3 de Pieltain (dry-run/apply) conservando el `public_id`/catálogo/aliases de la No.3 | Backup + confirmación de BD; no ejecutar en producción sin autorización |
| `test_repair_index_split_pieltain.ps1` | Prueba en dev del split sobre `osap_api_repair_test` | Solo dev/test; crea y borra su BD de test |
| `export_api_schema_inventory.py` | Exporta el esquema desde information_schema | Requiere confirmar la BD; bloquea producción salvo autorización explícita |
| `backfill_source_ids.py`, `backfill_index_url_aliases.py` | Backfills de identificadores y aliases | No repetir sin comprobar idempotencia y estado previo |

## 3. Despliegue y comprobación

El inventario operativo incluye:

- `deploy.ps1`, `deploy_all.ps1`, `deploy_with_maintenance.ps1`: procedimientos de despliegue.
- `deploy_ads.ps1`: despliega `ai_publicidad` (tar + `pip install -e .` + restart de `ai-publicidad`) y verifica que `/auth/session` sea POST-only y valide `Origin`. Uso: `powershell -File script/deploy_ads.ps1`.
- `deploy_blog.ps1`: despliega `osap-blog` (tar + `requirements.txt` + restart de `osap-blog`) y verifica `/health`, que GET `/auth/session?token=` devuelva 405 y que POST con `Origin` ajeno devuelva 403. Requiere `OSAP_BLOG_SESSION_SECRET` en `/etc/openmusicrepository/osap-blog.env`. Uso: `powershell -File script/deploy_blog.ps1 -Apply` (sin `-Apply` es dry-run).
- Scripts de backup, comprobación y smoke test.
- `restart-dev.ps1`, `restart-dev.*` y `osap-tunnel.ps1`: desarrollo local.

La existencia de estos scripts no demuestra que fueran el mecanismo utilizado en el último despliegue. Para conocer el procedimiento efectivo hay que revisar los registros de ejecución y comprobar la aplicación pública y los servicios desplegados.

No ejecutar un script de despliegue ni un smoke test que realice escrituras sin autorización expresa. El backup debe preceder a cualquier migración o cambio de datos.

## 3b. Resolución de personas (`osap-storage/scripts/`)

| Script | Función | Uso |
|---|---|---|
| `resolve_persons_phase1.py` | Resolución determinista local (ocultas + `works_person_import`) contra `persons`, `persons_aliases` y RISM (`rism_persons`/`rism_person_names`), con puente `rism_canonical_id` y backup JSON previo | `.venv/bin/python scripts/resolve_persons_phase1.py --dry-run` (por defecto) / `--apply --allow-prod` |
| `resolve_persons_phase2_external.py` | Verificación externa por lotes vía Wikidata (priorizando por nº de obras) con puente anti-duplicados por QID/MBID/VIAF/GND/RISM/IMSLP/BNE y caché local reanudable | `.venv/bin/python scripts/resolve_persons_phase2_external.py --dry-run --limit-hidden 100 --limit-wpi 100` / `--apply --allow-prod` |
| `enrich_persons_from_wikidata_qid.py` | Enriquecimiento por lotes (50 QIDs/req) de personas visibles con `wikidata_qid`: biografías Wikipedia (`es`/`en`), nacionalidad `P27`, imagen `P18`, fechas y era | `.venv/bin/python scripts/enrich_persons_from_wikidata_qid.py --dry-run` / `--apply --allow-prod` |
| `link_wikidata_qids_via_authorities.py` | Vincula `wikidata_qid` en `persons_identity` de forma determinista consultando Wikidata SPARQL por lotes de 180 para VIAF (`P214`), GND (`P227`) y RISM (`P5504`) | `.venv/bin/python scripts/link_wikidata_qids_via_authorities.py --dry-run` / `--apply --allow-prod` |
| `enrich_open_works_metadata.py` | Enriquecimiento determinista de obras de fuentes abiertas: instrumentación desde títulos, año y `works_epoch_id` (desde año o fechas del compositor) | `.venv/bin/python scripts/enrich_open_works_metadata.py --dry-run` / `--apply --allow-prod` |
| `clean_works_titles.py` | Limpieza determinista de títulos en `osap_storage.works` (MARC21 `::`, autor pegado, tonalidad, instrumentación), conservando el original en `works_song_name` | `.venv/bin/python scripts/clean_works_titles.py --dry-run` / `--apply --allow-prod` |
| `recover_open_works_composers.py` | Recupera compositores e instrumentación desde cabeceras MEI (`CRIM_CHORAL`) y LilyPond (`MUTOPIA_LY`) almacenadas en R2 y enlaza `works_person_roles` | `.venv/bin/python scripts/recover_open_works_composers.py --dry-run` / `--apply --allow-prod` |
| `clean_persons_names.py` | Limpia nombres malformados en `osap_storage.persons` (`@CPDL`, prefijos de rol, `ALL CAPS`, fechas), fusiona ocultos duplicados y promueve visibles con autoridad verificada | `.venv/bin/python scripts/clean_persons_names.py --dry-run` / `--apply --allow-prod` |
| `split_compound_persons.py` | Separa fichas compuestas de `osap_storage.persons` (co-autores con `and`/`&` y marcadores de rol como `harm.`, `arr.`, `lyrics by`), reutiliza o crea fichas individuales, mueve los vínculos en `works_person_roles` con su rol real y oculta la ficha compuesta (enganchado al pipeline diario) | `.venv/bin/python scripts/split_compound_persons.py --dry-run` / `--apply --allow-prod` |

## 4. Reglas de seguridad

1. Identificar el entorno efectivo y la base de datos de destino antes de ejecutar.
2. Revisar argumentos, defaults y conexiones que el script realmente utiliza; no fiarse solo del nombre del fichero.
3. Para producción, disponer de backup verificable y plan de rollback.
4. Distinguir un rebuild en shadow de un rebuild que cambia IDs públicos.
5. No ejecutar backfills ni migraciones repetidamente sin confirmar idempotencia.
6. No usar datos ni credenciales de producción desde un entorno local con permisos de escritura.
7. Después de un cambio de índice, comprobar obras, representaciones, IDs públicos, aliases, sitemaps y rutas antiguas.
8. Registrar commit, comando exacto, entorno, resultados y cualquier escritura realizada.

## 5. Documentación relacionada

- [Inventario de scripts](../../script/README.md).
- [Entorno de desarrollo](dev-environment.md).
- [Versionado y releases](versioning.md).
- [Auditoría de asociaciones del índice](auditoria-index-2026-11-24.md).
- [Arquitectura actual](current-architecture.md).
