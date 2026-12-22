# Scripts de OSAP API

**Estado:** VIGENTE, inventario contrastado con `script/` (sin `script/oneoff/`) y [script/README.md](../../script/README.md).  
**Revisión:** 2026-12-22.

La fuente de verdad para saber qué scripts existen y cuáles son estables es `script/README.md`. Este documento explica su función y las precauciones operativas. No ejecutar un script solo porque aparezca en un informe histórico.

## 1. Clasificación

- **Estables / operativos:** forman parte de la aplicación, de un timer, del despliegue o de una operación recurrente. Deben tener documentación y pruebas cuando corresponda.
- **One-off:** análisis, experimentos, trazas y backfills históricos. No forman parte del ciclo normal y no deben ejecutarse automáticamente en producción.
- **Temporales de sonda:** `_tmp_*` son comprobaciones manuales de diagnóstico; no son operativos y no deben usarse como runbook.

El contenido de `script/oneoff/` es histórico. Antes de reutilizar una herramienta de esa carpeta hay que revisar su código, dependencias, alcance y destino de datos.

`script/maintenance.html` es la página estática de mantenimiento que sirve el proxy; `script/sql/` y `script/normalize_omr_download_urls.sql` son piezas SQL de limpieza puntual, no scripts lanzables.

## 2. Índice de búsqueda y mantenimiento del índice

| Script | Función | Uso / precaución |
|---|---|---|
| `index_works.py` | Construye/actualiza obras y representaciones del índice local (`index_works` + `index_representations`) para los proveedores indicados | Puede modificar datos del índice; revisar proveedores, rango y destino |
| `sync_index.py` | Sincronización incremental con estado en `sync_state` (IMSLP, OMR, Mutopia, MusicBrainz) y refresco final de `catalog_public_stats` | Verificar origen, rango y destino antes de ejecutarlo |
| `refresh_catalog_stats.py` | Recalcula y guarda en `osap_api.app_config` (`catalog_public_stats`) las cifras públicas de obras y compositores | Seguro (solo actualiza 1 fila de `app_config`); `python script/refresh_catalog_stats.py` |
| `sync_open_works_metadata_to_index.py` | Propaga `instrumentation`, `year` y `person_id`/`composer_name` desde `osap_storage` a `osap_api.index_works` (solo campos vacíos, sin tocar IDs ni slugs) | Seguro e idempotente; `python script/sync_open_works_metadata_to_index.py` |
| `sync_dalitio_primary_sources.py` | Incorpora `https://music.dalitio.de/` como fuente primaria (`provider='dalitio'`, `quality=100`) en las obras de Christoph Dalitz y enlaza su web oficial en `osap_storage.persons` | Seguro e idempotente; `python script/sync_dalitio_primary_sources.py --dry-run` / `--apply` |
| `merge_index_duplicates.py` | Fusiona obras duplicadas seguras (mismo `person_id` + `title_key` limpio sin autor incrustado + sin conflicto de catálogo/número), mueve representaciones y registra cada ID absorbido en `legacy_index_map` para 301 automático | Ejecutar siempre `--dry-run` antes de `--apply` |
| `rebuild_index_safe.py` | Rebuild en shadow y merge conservando IDs y `public_id` | Revisar backup, métricas y mapa de IDs antes del corte |
| `rebuild_index.py` | Upsert del índice; `--full` exige `--allow-id-change` | No usar `--full` sin plan explícito de IDs, aliases y redirects |
| `weekly_novelties.py` | Rutina semanal: import IMSLP/CPDL → normalización en storage → rebuild seguro → IndexNow | Verificar timer y última ejecución; `--apply` controla toda escritura |
| `migrate_index_schema.py` | DDL idempotente del esquema del índice | Es una operación de esquema; revisar migraciones aplicadas primero |
| `finalize_index_identity.py`, `resolve_index_composers.py`, `normalize_index_identity.py` | Normalización y resolución de identidad del índice (dry-run por defecto) | Validar muestra, duplicados y relaciones antes de `--apply` |
| `audit_index_associations.py` | Diagnóstico SQL de solo lectura de títulos/números incompatibles | Requiere confirmar la BD; bloquea producción salvo autorización explícita |
| `repair_index_split_pieltain.py` | Split dirigido No.1/No.3 de Pieltain (dry-run/apply) conservando `public_id`/catálogo/aliases de la No.3 | Backup + confirmación de BD; no ejecutar en producción sin autorización |
| `test_repair_index_split_pieltain.ps1` | Prueba en dev del split sobre `osap_api_repair_test` | Solo dev/test; crea y borra su BD de test |
| `repair_unindexed_resources.py` | Repara recursos de storage que no llegaron a `index_representations` (PDMX absorbidos) sin cambiar IDs ni URLs públicas | `--dry-run` por defecto; `--apply --allow-prod` escribe |
| `reconcile_imslp_reps.py` | Reconcilia representaciones IMSLP mal asignadas por número/Op (reasigna o borra, nunca deja obra sin URL) | Dry-run por defecto; no toca CPDL |
| `fix_imslp_rep_dupes.py` | Elimina representaciones IMSLP duplicadas por misma URL en varias obras conservando la de título coincidente | Dry-run por defecto; no toca CPDL |
| `hash_index_representations.py` | Calcula SHA-256 de los MusicXML del índice y detecta/deduplica por contenido | Lectura de R2/CDN con coste; `--dedupe --apply` consolida |
| `drop_cpdl_index_rows.py` | Elimina copias CPDL del índice local (representaciones `provider='cpdl'` y obras huérfanas) | Idempotente; CPDL ya es provider vivo en storage |
| `backfill_source_ids.py`, `backfill_index_url_aliases.py` | Backfills de identificadores y aliases estables (`provider + URL`) | No repetir sin comprobar idempotencia y estado previo |
| `indexnow.py` | Notifica a IndexNow las URLs de obra actualizadas recientemente (best-effort) | Requiere clave y fichero de verificación en `web/public/` |
| `notify.py` | Crea una notificación global o personal en la bandeja de la app | Sin `--user` avisa a administradores; usar credenciales del job |
| `v6_index_preview.py` | Previsualiza el índice V6 desde el feed de Storage y puede compararlo con el índice actual/sitemap | No escribe el índice; solo staging SQLite |
| `reconstruct_works.py` | Reconstrucción de diagnóstico por obra con el matcher actual (Fase 5.7) | Experimental; no modifica ranking ni autoridades |
| `reconcile_membership.py` | Reconciliador de membresía Support → overrides `user_quota_overrides` (cada 15 min) | Idempotente y tolerante a fallos; `--apply` ejecuta |
| `audit_*` / `_tmp_*` | Sondas de diagnóstico de solo lectura | Temporales; no usar como procedimiento estable |

## 3. Migraciones y esquema

| Script | Función | Uso / precaución |
|---|---|---|
| `migrate_api.py` | Aplica las migraciones SQL de `migrations/*.sql` pendientes y las registra en `schema_migrations` | No asumir que `IF NOT EXISTS` corrige drift en BD poblada |
| `migrate_index_schema.py` | Migraciones de esquema del índice (una vez por despliegue) | Solo esquema; no toca filas |
| `migrate_amigos_schema.py` | Crea de forma idempotente las cinco tablas de «Los Amigos» | `--dry-run` imprime plan y DDL; aplicar solo autorizado |
| `migrate_amigos_group_uuid.py` | Unifica `amigos_groups.id` y FKs hijas a UUID de 36 caracteres | `--dry-run` / `--apply --map`; revisar FKs antes |
| `migrate_contributions_schema.py` | Crea de forma idempotente las cuatro tablas de aportaciones | `--dry-run` recomendado; no ejecutar en Dev/Prod sin autorización |
| `export_api_schema_inventory.py` | Exporta tablas, columnas, índices y claves foráneas desde `information_schema` | Solo lectura; requiere confirmar la BD |

## 4. Enriquecimiento, autoridades y datos externos

| Script | Función | Uso / precaución |
|---|---|---|
| `apply_enrichment.py` | Aplica candidatos de `enrichment_candidates` rellenando solo campos vacíos de `osap_storage.persons` y registra auditoría | Dry-run por defecto; `--apply` escribe |
| `backfill_persons.py` | Genera SQL de backfill de años, nombre partido y nacionalidad en `persons` sin sobrescribir datos | `python script/backfill_persons.py --out updates.sql` |
| `enrich_entity.py` | Enriquece una persona u obra desde Wikidata y, opcionalmente, valida/enlaza un manifiesto IIIF | Con `--stage` deja candidatos; no toca works/persons/índice |
| `enrich_identifiers.py` | Enriquece identificadores de obras/compositores (ISNI, VIAF, LCCN, MusicBrainz, Wikidata, ISWC best-effort) | Archiva en `data/authority/`; sin credenciales |
| `enrich_identity_batch.py` | Enriquecimiento por lotes de personas con `wikidata_qid` hacia `enrichment_candidates` | Dry-run por defecto; solo staging |
| `enrich_provider_descriptions.py` | Regenera descripciones multi-idioma de `providers` con datos reales del índice | Idempotente; reescribe `providers.description` |
| `download_composers.py` | Descarga compositores desde Wikidata (SPARQL) a JSON local | Paginado por OFFSET; `--limit` para pruebas |
| `download_mbdump.ps1` | Descarga reanudable del dump completo de MusicBrainz (~7.5 GB) | `curl -C -`; indicar `-Dest` |
| `extract_mbdump_files.py` | Extrae `mbdump/work` y `mbdump/l_artist_work` del dump en streaming | Rutas locales configuradas en cabecera; revisar antes |
| `extract_composers_from_dump.py` | Extrae compositores del dump completo de Wikidata (`latest-all.json.bz2`) | Streaming bz2; salida a `data/authority/` |
| `build_composer_index.py` | Construye índice de compositores desde `artist.tar.xz` de MusicBrainz (JSONL) | Autocontenido; salida `composers_index.json` |
| `build_composers_index.py` | Fusiona fuentes de compositores en un único `composers_index.json` | Acepta `--src nombre=fichero` |
| `descargacdpl.py` | Descarga el catálogo CPDL vía Cargo API con Playwright (supera Cloudflare) | Guarda `cpdl_bbdd_completa.json` junto al script |
| `fix_mozart_bio.py` | Genera y guarda la biografía de Mozart en un reintento puntual | Script de corrección histórico; revisar antes de reutilizar |

## 5. Despliegue, backup y comprobación

| Script | Función | Uso / precaución |
|---|---|---|
| `build-web.ps1` | Compila el bundle SSR y la SPA de `web/` en orden | `pwsh script/build-web.ps1 [-RestartSSR]` |
| `predeploy_backup.ps1` | Crea en `RemoteIA` backup `.sql.gz` de cada BD y `.tar.gz` de cada programa | Punto de rollback; revisar espacio y resultado |
| `deploy.ps1` | Despliega `osap-api` y la SPA (backend + `web/dist` + configuración de producción) | Requiere revisar alcance; no ejecutar sin autorización |
| `deploy_all.ps1` | Construye SPA/SSR y sube los cuatro backends a `RemoteIA`; reinicia y comprueba salud | No toca BBDD; revisar logs tras ejecutar |
| `deploy_with_maintenance.ps1` | Activa mantenimiento, ejecuta `deploy_all.ps1` y deja mantenimiento activo para revisión | Desactivar después con `web/scripts/maintenance.ps1 -RemoteOnly -Off` |
| `deploy_ads.ps1` | Despliega `ai_publicidad` y verifica `/auth/session` POST-only y validación de `Origin` | `powershell -File script/deploy_ads.ps1` |
| `deploy_blog.ps1` | Despliega `osap-blog` y verifica `/health`, 405 en GET de sesión y 403 con `Origin` ajeno | Requiere `OSAP_BLOG_SESSION_SECRET`; `-Apply` para aplicar |
| `osap-daily-review.sh` | Revisión diaria del VPS; email solo con incidencias y resumen de enriquecimiento | Timer del VPS; no ejecutar a mano salvo diagnóstico |
| `verify-auth-m2m.ps1` | Smoke M2M tras despliegue (Auth, Support y fachada de colaboradores) | Falla con código distinto de 0 si algo no responde |
| `smoke-seo.ps1` | Comprueba que las fichas públicas no son solo SPA (títulos, canonical) con User-Agent de Googlebot | Solo lectura; `-BaseUrl` opcional |
| `smoke-web.ps1` | Smoke de ficha legado, acciones OMR y SEO de idioma (canónica + hreflang) | `-BaseUrl` por defecto `http://osap-app` |
| `check-versions.ps1` | Verifica que los cuatro `pyproject.toml` y `web/package.json` comparten versión A.B.C | Solo lectura |
| `_tmp_verify_ads_panel.sh`, `_tmp_probe_local.ps1`, `_tmp_wp.ps1` | Sondas manuales temporales de diagnóstico (panel ads, estado de repos, rutas admin) | No operativas; no usar como runbook |

La existencia de estos scripts no demuestra que fueran el mecanismo utilizado en el último despliegue. Para conocer el procedimiento efectivo hay que revisar los registros de ejecución y comprobar la aplicación pública y los servicios desplegados.

No ejecutar un script de despliegue ni un smoke test que realice escrituras sin autorización expresa. El backup debe preceder a cualquier migración o cambio de datos.

## 6. Desarrollo local

| Script | Función | Uso |
|---|---|---|
| `check-dev.ps1` | Estado rápido de servicios locales, puertos, healthchecks y últimos logs | `pwsh script/check-dev.ps1` (no bloquea ni reinicia) |
| `osap-panel.py`, `osap-panel.ps1` | Panel de control web local tipo XAMPP (`http://127.0.0.1:8999`) para arrancar/parar/reiniciar servicios, matar procesos colgados, compilar frontend y ver logs en vivo | `pwsh script/osap-panel.ps1 [-NoAdmin]` (eleva UAC por defecto) o acceso directo *OSAP Control Panel* en Escritorio |
| `restart-dev.ps1`, `restart-dev.cmd` | Mata y levanta los servicios OSAP locales esperando sus healthchecks | `restart-dev.cmd` (doble clic) o `pwsh script/restart-dev.ps1` |
| `install-dev-autostart.ps1` | Crea/actualiza tarea programada que ejecuta `restart-dev.ps1` al iniciar sesión | `pwsh script/install-dev-autostart.ps1 [-Remove]` |
| `osap-tunnel.ps1` | Abre manualmente el túnel SSH 3307 → MySQL de producción | Por defecto cerrado; `-Start` |
| `rotate-dev-tokens.ps1` | Rota tokens internos de dev (`osap-internal`, `ai-noticias`) y reinicia servicios | Guarda en `%LOCALAPPDATA%\osap-dev\*.txt`; opción de tarea semanal |
| `run-news-digest.ps1` | Ejecuta `src.osap.news_digest` en dev (dry-run por defecto) | `-Send` encola en Support; sin él genera `.eml` |
| `sync_db_down.ps1` | Sincroniza `osap_api` de producción a desarrollo (solo lectura en origen, excluye `app_config`) | Requiere SSH sin contraseña a `RemoteIA` |
| `pre_dbadmin_tunnel.ps1` | Túnel SSH heredado de otro proyecto (`facturas-pre`) para phpMyAdmin | Residual, no forma parte de la operación OSAP |
| `maintenance.html` | Página estática servida durante mantenimiento | No es un script ejecutable |

## 7. SQL de limpieza puntual

- `script/normalize_omr_download_urls.sql`: normalización puntual de URLs de descarga OMR.
- `script/sql/2026-10-18-cleanup-pseudo-apply.sql`, `2026-10-18-cleanup-pseudo-dryrun.sql`, `2026-10-18-normalize-pseudo-index.sql`, `2026-10-18-works-year-range.sql`: limpiezas y normalizaciones de datos fechadas en octubre de 2026.

Son piezas de ejecución manual y alcance acotado; revisar siempre con el backup y el plan de rollback correspondiente.

## 8. Resolución de personas (`osap-storage/scripts/`)

| Script | Función | Uso |
|---|---|---|
| `resolve_persons_phase1.py` | Resolución determinista local (ocultas + `works_person_import`) contra `persons`, `persons_aliases` y RISM, con puente `rism_canonical_id` y backup JSON previo | `.venv/bin/python scripts/resolve_persons_phase1.py --dry-run` / `--apply --allow-prod` |
| `resolve_persons_phase2_external.py` | Verificación externa por lotes vía Wikidata con puente anti-duplicados por QID/MBID/VIAF/GND/RISM/IMSLP/BNE y caché local reanudable | `.venv/bin/python scripts/resolve_persons_phase2_external.py --dry-run --limit-hidden 100 --limit-wpi 100` / `--apply --allow-prod` |
| `enrich_persons_from_wikidata_qid.py` | Enriquecimiento por lotes de personas visibles con `wikidata_qid`: biografías, nacionalidad, imagen, fechas y era | `.venv/bin/python scripts/enrich_persons_from_wikidata_qid.py --dry-run` / `--apply --allow-prod` |
| `link_wikidata_qids_via_authorities.py` | Vincula `wikidata_qid` en `persons_identity` consultando Wikidata SPARQL por lotes para VIAF, GND y RISM | `.venv/bin/python scripts/link_wikidata_qids_via_authorities.py --dry-run` / `--apply --allow-prod` |
| `enrich_open_works_metadata.py` | Enriquecimiento determinista de obras de fuentes abiertas: instrumentación, año y `works_epoch_id` | `.venv/bin/python scripts/enrich_open_works_metadata.py --dry-run` / `--apply --allow-prod` |
| `clean_works_titles.py` | Limpieza determinista de títulos en `osap_storage.works` conservando el original en `works_song_name` | `.venv/bin/python scripts/clean_works_titles.py --dry-run` / `--apply --allow-prod` |
| `recover_open_works_composers.py` | Recupera compositores e instrumentación desde cabeceras MEI/LilyPond en R2 y enlaza `works_person_roles` | `.venv/bin/python scripts/recover_open_works_composers.py --dry-run` / `--apply --allow-prod` |
| `clean_persons_names.py` | Limpia nombres malformados en `osap_storage.persons`, fusiona ocultos duplicados y promueve visibles verificados | `.venv/bin/python scripts/clean_persons_names.py --dry-run` / `--apply --allow-prod` |
| `split_compound_persons.py` | Separa fichas compuestas de `osap_storage.persons` en fichas individuales y mueve vínculos con su rol real | `.venv/bin/python scripts/split_compound_persons.py --dry-run` / `--apply --allow-prod` |

## 9. Reglas de seguridad

1. Identificar el entorno efectivo y la base de datos de destino antes de ejecutar.
2. Revisar argumentos, defaults y conexiones que el script realmente utiliza; no fiarse solo del nombre del fichero.
3. Para producción, disponer de backup verificable y plan de rollback.
4. Distinguir un rebuild en shadow de un rebuild que cambia IDs públicos.
5. No ejecutar backfills ni migraciones repetidamente sin confirmar idempotencia.
6. No usar datos ni credenciales de producción desde un entorno local con permisos de escritura.
7. Después de un cambio de índice, comprobar obras, representaciones, IDs públicos, aliases, sitemaps y rutas antiguas.
8. Registrar commit, comando exacto, entorno, resultados y cualquier escritura realizada.

## 10. Documentación relacionada

- [Inventario de scripts](../../script/README.md).
- [Entorno de desarrollo](dev-environment.md).
- [Versionado y releases](versioning.md).
- [Arquitectura actual](current-architecture.md).
- [Base de datos actual](database-current.md).

El análisis histórico de asociaciones del índice se conserva en [docs/OLD/audits/auditoria-index-2026-11-24.md](../OLD/audits/auditoria-index-2026-11-24.md).
