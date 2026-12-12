# Versionado OSAP

## Política: versión única coordinada con clasificación A.B.C

Todos los programas de OSAP comparten **una sola versión** y se suben y etiquetan juntos:

- `osap-api` (backend + SPA)
- `osap-storage` (+ admin web)
- `osap-auth` (+ web)
- `osap-support`

No se versiona cada parte por separado. Así se evita mantener una matriz de dependencias
(«api 3.x requiere storage 2.1»): un número describe el conjunto completo y es desplegable
como un todo.

## Regla obligatoria: índice y URLs públicas

Ningún reindexado puede cambiar IDs públicos (`index-*`), slugs o URLs sin una **tabla de
correspondencia** `id_anterior → id_nuevo` y un **301** para cada URL antigua. Antes de
desplegar:

1. Conservar la tabla anterior o generar el mapa completo.
2. Verificar que cada URL del sitemap anterior tiene un destino 200.
3. Añadir una prueba que recorra una muestra de IDs antiguos y compruebe el 301.
4. No retirar el mapa hasta que Search Console deje de mostrar 404 históricos.

Si no se puede garantizar el mapa, no se cambia el índice. Un 301 hacia un ID inexistente no
es una redirección válida.

## Semántica A.B.C

- **A — Orientación (MAJOR).** Cambio de orientación del conjunto: modelo/esquema de datos o
  contrato que rompe compatibilidad. **Antes de empezar un A se crea un punto de control**:
  tag anotado de la última estable y rama de mantenimiento `mantenimiento/A.(B-1).x` para
  seguir corrigiendo la línea anterior mientras sale el A. Afecta a todos los programas y
  exige plan de migración reversible.
- **B — Mejora (MINOR).** Capacidad o mejora nueva, **compatible** (contratos aditivos, sin
  migración destructiva). Puede afectar a uno o varios programas.
- **C — Corrección (PATCH).** Corrección ligera de un defecto existente contenida en **un solo
  programa**; no cambia contratos ni esquema y la compatibilidad entre programas se mantiene
  intacta. Debe venir con una prueba que demuestre la corrección.

> **Mejora sobre la definición inicial:** el alcance (cuántos programas toca) y la
> compatibilidad (rompe o no) son dos ejes distintos. Se clasifica por ellos, no por el número
> de ficheros:
> - ¿Rompe contrato o esquema de datos? → **A**.
> - No rompe: ¿aporta capacidad nueva? → **B**; ¿corrige un defecto existente? → **C**.
> - El nº de programas tocados se anota en la entrada del historial como alcance, pero **un C
>   nunca puede tocar más de un programa** (si toca dos, es B).

## Reglas duras (el agente las hace cumplir antes de commitear)

1. **Un número para todo el conjunto.** Aunque un C solo cambie un programa, la versión de
   entrega sube para los cuatro. Prohibido versionar un programa en solitario.
2. Toda entrega actualiza y **alinea** `version` en los cuatro `pyproject.toml` y en
   `osap-api/web/package.json`. Se verifica con `script/check-versions.ps1`.
3. **Tag anotado `vX.Y.Z` en los cuatro repos**, aunque su contenido no cambie, para dejar
   claro qué revisión del conjunto está en producción.
4. Clasificación obligatoria **antes** de tocar código. Un cambio que rompe contrato nunca es
   B; uno que toca dos programas nunca es C.
5. Un **A** exige tag y rama de mantenimiento de la línea anterior desde la última estable;
   las correcciones a esa línea anterior son C sobre `A.(B-1).x` (suben el 3.er dígito).
6. No se reutiliza un número ya publicado; no hay contenido distinto bajo la misma versión; no
   se saltan dígitos.
7. Cada entrega añade una entrada al **Historial** con la clasificación (A/B/C), el alcance por
   programa y la evidencia de verificación.
8. Pre-release opcional `X.Y.Z-rc.N`; nunca en producción sin promover a `X.Y.Z` estable.
9. Un **A** o un **B** exigen actualizar el historial y, si aplica, la guía de migración.

## Cómo lo aplica el agente

- Antes de commitear indica la clasificación (**A/B/C**) y la versión objetivo.
- Si un «C» toca más de un programa, lo reclasifica a B y lo avisa.
- No modifica `version` salvo para preparar una entrega; entonces actualiza los cuatro
  `pyproject.toml` + `web/package.json` y ejecuta `script/check-versions.ps1`.
- No crea ni empuja tags/releases sin autorización explícita.

## Cambios operativos (no suben versión)

Artefactos operativos —ficheros de verificación de buscadores (p. ej. `yandex_<id>.html`,
`BingSiteAuth.xml`), `robots.txt` o ajustes de proxy/nginx— se registran como operativos y
**no** constituyen una entrega: no suben la versión ni requieren entrada en el historial.
Sí se commitean en el repo correspondiente para que el despliegue los reproduzca.

## Decisión rápida

| Cambio | A | B | C |
|---|---|---|---|
| Rompe contrato/esquema | sí | no | no |
| Capacidad nueva | puede | sí | no |
| Solo corrige un defecto | no | no | sí |
| Programas afectados | todos | ≥1 | exactamente 1 |

## Historial
- **6.7.1 (C) — osap-api (2026-12-12)**: fusiona los duplicados de «Ave verum»
  (`index-41648` y `index-35291`) en el canónico `index-40439`: se mueven sus
  representaciones (queda con 81 reps / 6 proveedores, incluidos 24 OMR), se crean
  alias `old_id→40439` y la ficha pública resuelve IDs antiguos. La búsqueda devuelve
  una sola ficha y la página del compositor ya no muestra las copias. Los OMR/MXL se
  ordenan justo después de dalitio y el botón del visor de MusicXML se etiqueta
  «Reproducir». Sin cambios de esquema. Copia previa:
  `~/backups/merge-ave-verum-20261212-171114`.
- **6.7.0 (B) — osap-api (2026-12-12)**: búsqueda pública **única** sobre el índice
  local. La caja superior abre siempre `/obras` (no hay intent ni redirecciones a
  ficha de compositor); los términos se combinan con AND contra título **y**
  compositor, así que `Ave verum Mozart` y `Mozart Ave verum` producen la misma
  consulta y el mismo total. La ficha del compositor es el criterio de compositor:
  mismo índice, filtro de persona. `/searches` (pipeline de proveedores) queda para
  admin/ingestión, fuera del camino público. Se añade `total` a `/works/search` y
  el parámetro `composer`; la ficha del compositor muestra sus 161 entradas de
  Dalitz (las 4 sin fuente incluidas). Sin cambios de esquema.
- **6.6.8 (C) — osap-api (2026-12-12)**: la caja de búsqueda detecta un compositor
  dentro de una consulta libre, aunque haya una errata (`mozaart` → `Mozart`) o venga
  mezclado con el título en cualquier orden; separa el compositor del título y lanza
  **una única búsqueda estructurada** (mismo `query`+`composer` para «Ave verum
  Mozart» y «Mozart Ave verum»). Composer-only sigue abriendo la ficha si es único;
  apellidos ambiguos (varios Mozart) buscan por ese apellido. Sin cambios de API ni
  datos. Evidencia: SPA compilada (`index-CeJlHwN6.js`); el intent ya devolvía el
  mismo `{label:"ave verum",composer:"Mozart"}` para ambos órdenes correctos.
- **6.6.7 (C) — osap-api (2026-12-12)**: buscar un nombre/apellido de compositor
  (`Dalitz`) lleva a su **ficha pública** en lugar de a una búsqueda de obras
  limitada; así la cifra y el listado coinciden con «busco compositor X». La ficha
  muestra `161 entradas · 157 con fuente`, porque 4 entradas del índice no tienen
  página en el catálogo del compositor. Sin cambios de API ni datos. Evidencia:
  `/composers?q=Dalitz` devuelve un único compositor (`5d8d…`, 161 obras); SPA
  compilada (`index-C6gYEh9a.js`).
- **6.6.6 (C) — osap-api (2026-12-12)**: la ficha de compositor lista las obras con
  **fuente oficial en la web del compositor** (157 de 161 en Dalitz, incluida «Missa
  Tribus Vocibus»), ocultando 4 ediciones de terceros sin página propia. Se amplía la
  sincronización de music.dalitio.de por slug, alias, traducciones, colecciones
  (Ulenberg, Magnificat por tonos, Bicinia) e instrumentales (Aria, Lute, Recorder),
  pasando de 91 a 157 enlaces primarios. `index-works` expone `representations`,
  `providers` y `has_dalitio`; la lista usa el índice completo, no el límite de 100 de
  la búsqueda fusionada. Sin cambios de esquema. Evidencia: 157 obras enlazadas, la
  Missa enlaza dalitio primero, SPA compilada (`index-Ih756u1H.js`).
- **6.6.5 (C) — osap-api (2026-12-12)**: la ficha de compositor muestra **todas** las
  obras del índice (hasta 300) en lugar de quedarse con los 100 primeros resultados
  de la búsqueda compartida. Esto ocultaba obras como «Missa Tribus Vocibus»
  (`index-182554`), que ya está indexada y tiene `music.dalitio.de` como primera
  representación. Sin cambios de API ni de datos. Evidencia: SPA compilada
  (`index-CPu9PP_u.js`), `/compositores/{id}/index-works` devuelve 161 obras e
  incluye la Missa; la ficha pública de la obra enlaza dalitio antes que CPDL.
- **6.6.4 (C) — osap-api (2026-12-12)**: el ítem «Blog» del panel de administración
  abre ahora **osap-blog** (`https://blog.openmusicrepository.com/admin`) mediante el
  handoff de sesión (POST a `/auth/session`, sin refresh compartido) y aterriza en su
  escritorio. El blog interno de Amigos queda como «Blog de Amigos» (se sigue viendo
  en `/amigos/articulos`). Así los artículos creados en el editor del blog se ven en
  `blog.openmusicrepository.com` y en su dashboard («Ver»). Sin cambios de API ni de
  blog. Evidencia: SPA compilada (`index-Ck3-ey98.js`), blog 1.4.0 con roles
  admin/editor y `/admin` redirigiendo a `/login`; handoff `/auth/session` verificado
  con 303 y navegación interna.
- **6.6.3 (C) — osap-api (2026-12-11)**: prioriza la fuente primaria del compositor
  (`provider='dalitio'`, `quality=100`) al ordenar las representaciones de una obra.
  Antes el `ORDER BY provider, format` ponía CPDL/IMSLP por delante y el enlace oficial
  de `music.dalitio.de` quedaba al final (o fuera de la vista). La sincronización de
  las 78 obras del catálogo de Dalitz ya estaba aplicada (91 enlaces, 0 nuevas): las
  obras sin `dalitio` no están en su repositorio. Sin cambios de datos ni de esquema.
  Evidencia: `/api/v1/works/public/index-176601` devuelve `dalitio` primero y la ficha
  enlaza `music.dalitio.de` antes que CPDL; ruff y tests del índice verdes.
- **6.6.0 (B) — handoffs admin, storage y sesión propia del blog (2026-11-25)**: cierra
  la corrección de los cuatro handoffs administrativos y los fallos detectados al revisar
  el ecosistema. `ai_publicidad` 0.6.0, `osap-blog`, `osap-support` y `osap-storage` usan
  POST con validación de `Origin` contra `admin_handoff_origins` (OSAP app). Se corrige el
  403 que quedaba tras el handoff: nginx bloqueaba la navegación a `/admin/maestros`
  (y `/favicon.ico`) porque el 303 llega sin `Referer`/`Origin` y desde una IP de
  Cloudflare; ahora se acepta la petición si existe `osap_storage_admin` (o
  `osap_support_admin` en support) y el backend sigue validando el token y el scope.
  `osap-storage` tolera representaciones sin `relative_path` (obras externas) y cae al
  `file_id` en vez de devolver 500. El handoff del blog deja de compartir el refresh de
  OSAP: solo viaja el access token y el blog borra la cookie de refresh, evitando
  rotaciones cruzadas. Incluye la SPA 6.6.0 (`submitAdminHandoff`, visor `/muse/`) y los
  scripts `deploy_ads.ps1`/`deploy_blog.ps1`. Sin cambios de esquema, contrato ni IDs.
  Evidencia: POST storage 303 seguido de navegación permitida; support con la misma
  regla; `pytest tests/api/test_urls.py` 3; blog 22; build SPA; `nginx -t` y reload;
  `/admin/maestros` deja de devolver el 403 de nginx. Backup: configuración de storage,
  support y blog en `/root` y `/tmp` del servidor.
- **6.5.0 (B) — osap-api + osap-auth (2026-11-24)**: Chorus deja de compartir el
  refresh token de OSAP (enlaces sin tokens; el handoff ignora e invalida cookies
  heredadas) y crea su propia sesión OIDC con renovación proactiva. `osap-auth` limita
  la revocación por reuso de refresh a la sesión afectada (antes cerraba todas las
  sesiones del usuario y tumbaba el resto de programas). Incluye Chorus 0.16.7:
  agenda mensual al abrir, catálogo de cargos/roles/secciones, tipos «Letra» y «Todo»,
  botón de añadir obra siempre visible, «Pertenencias» desde los grupos de Chorus y migración a una cookie de sesión OIDC propia (se descartan las cookies heredadas del handoff).
  Sin cambios de contrato ni de esquema en OSAP. Evidencia: auth 37 tests; Chorus 121
  tests no-integración + migración 044; SPA compilada y desplegada; verificación en
  producción (0.16.6, catálogo 8+4, datos intactos).
- **6.4.2 (C) — osap-api (2026-11-24)**: retira la etiqueta «Compartir» de la barra de iconos de «Próximas actuaciones» (quedan solo los iconos, con `aria-label`), apunta el visor de OSAP a Chorus con `chorusBaseUrl()` y añade las herramientas de reparación del split de Pieltain (`script/repair_index_split_pieltain.py`, `script/test_repair_index_split_pieltain.ps1`, `tests/osap/test_index_title_key.py`) con su documentación. Corrige dos regresiones de calidad: identificador inválido en `test_search_enrichment_identity.py` y estrechamiento de tipos en las factorías de almacenes. Sin cambios de esquema, contrato ni IDs. Evidencia: `ruff`/`mypy` limpios; `pytest tests/osap` 979 passed/2 skipped; desplegado con mantenimiento verificado (503 → off), backup previo de SPA/osap-api, assets nuevos 200, `health` ok y chunk de eventos sin la etiqueta. Alcance: osap-api (C); versión del conjunto para los cuatro programas.
- **6.4.1 (C) — osap-api (2026-11-23)**: corrige los *quality gates* (`ruff`/`mypy`) y dos retornos de la capa de amigos/auth (`rotate_join_code` devuelve `dict`, `set_amigos_join_code` normaliza `dict(row)`, `auth_proxy` distingue `error_doc`), sin cambios de esquema, contrato ni IDs. Evidencia: `ruff`/`mypy` limpios; `pytest tests/osap` 968 passed/2 skipped; despliegue coordinado 6.4.1 con mantenimiento y backup. Alcance: osap-api (C); versión del conjunto para los cuatro programas.
- **6.4.0 (B) — osap-api (2026-11-19)**: enriquecimiento multifuente (fase 1): conector Wikidata (resolución `wbsearchentities` + extracción EntityData de personas/obras), utilidades IIIF (validación de manifiestos y enlace como fuente), staging `enrichment_candidates` y CLI `script/enrich_entity.py` (`--person|--work`, `--iiif-manifest`, `--stage`). Solo escribe en staging; no toca `works`/`persons`/índice. Diseño en `docs/osap/enriquecimiento-multifuente.md`. Evidencia: 6 tests, ruff/mypy limpios; prueba en vivo Mozart (22 candidatos) y “Eine kleine Nachtmusik” (Q12025).
- **6.3.0 (B) — osap-api (2026-11-19)**: sitemap de obras **curado** (solo obras con ≥N campos ricos; configurable con `OSAP_SITEMAP_WORKS_MIN_FIELDS`, `OSAP_SITEMAP_WORKS_LIMIT` y crecimiento semanal `OSAP_SITEMAP_WORKS_PER_WEEK`; `OSAP_SITEMAP_WORKS_MODE=all` revierte). En producción reduce de ~443k a ~11.9k URLs de obra (1 sub-sitemap). Se activa `osap-index-full.timer` (rebuild semanal seguro) para propagar el enriquecimiento IA al índice. Sin cambios de IDs, slugs ni URLs. Evidencia: `test_sitemap_router.py` + `test_seo_router.py` (27 en verde), ruff limpio; verificación en vivo `/sitemaps/works-1.xml` con 11.925 URLs.
- **6.2.3 (B) — OSAP + Chorus 0.11.3 (2026-11-17)**: mensajería en espacio de tres paneles con bandeja/enviados, agenda con ámbitos y tarjeta RSVP compacta; código de invitación de 7 días solo para gestores; redirecciones legacy/canonical y sitemap corregidos. Sin cambios de IDs, slugs ni URLs.
- **6.2.2 (B) — OSAP + Chorus 0.11.2 (2026-11-17)**: agenda personal para cualquier usuario, destinos grupo/sección/personas, tarjeta RSVP compacta; mensajería ampliable con bandeja y filtros; código de invitación de 7 días visible solo al gestor; corrección de redirecciones legacy/canonical y sitemap; normalización de complejidad del enriquecimiento. Sin cambios de IDs, slugs ni URLs.
- **6.2.1 (C) — osap-api (2026-11-17)**: corrige el sitemap: el índice se limita a páginas con URLs reales (evita 43 sub-sitemaps 404), añade `/sitemap_index.xml` y reduce la caché del índice. Sin cambios de IDs, slugs ni URLs.
- **6.2.0 (B) — OSAP + Chorus 0.11.0 (2026-11-17)**: agenda con destino personal, grupo, sección y personas; códigos de invitación de 7 días con rotación y solicitud con auto-aprobación; nickname con índice único y validación; mensajería con ventana ampliable y filtros de destinatarios; taxonomías globales. Sin cambio de IDs, slugs ni URLs.
- **6.1.1 (C) — osap-api + Chorus 0.10.1 (2026-11-17)**: corrige el detalle público de grupo (consulta pública sin include_inactive), restaura el formulario de alta desde grupos e inicio, añade código de invitación a la solicitud de acceso (auto-aprobación si coincide), mueve Mensajes del cuadro Comunicados a la ventana de mensajes y corrige el puerto interno de ai-noticias (8401) para liberar osap-videos (8400). Sin cambios de IDs, slugs ni URLs.

- **6.1.0 (B) — OSAP + Chorus 0.10.0 (2026-11-16)**: Chorus pasa a MySQL/MariaDB
  (`app/db.py`, esquema `migrations/mysql/001_schema.sql`, migración de datos);
  edición de grupo y miembros con propagación a OSAP como fuente única; bandeja y
  respuesta de mensajes, contacto con administración y filtros por nombre/cargo/rol/
  sección; taxonomías globales de tipos, cargos, roles y secciones con CRUD en Admin;
  formulario de usuario con entidades de solo lectura y solicitud de grupo con
  grupo/cargo/rol/sección; enlaces de alta restaurados. Sin cambio de IDs, slugs ni URLs.
  Migraciones: Chorus 010; OSAP crea tablas de taxonomía al arrancar. Evidencia:
  Chorus 42, OSAP amigos 69, `tsc` y build. Punto de control previo: `v6.0.1`.

- **6.0.1 (C) — osap-api (2026-11-16)**: correcciones de interfaz tras la liberación:
  cuenta sin las antiguas entidades de auth, grupos de «Los amigos» en la ficha,
  preferencias de noticias plegadas y botones «todos» destacados, detalle de grupo dentro
  de la SPA y tipo Coral/Banda visible. Producción actualizada con `web/dist`; sin cambios
  de contrato, esquema ni IDs.

- **6.0.0 (A) — conjunto OSAP + Chorus 0.9.0 (2026-11-16)**: salto de orientación que
  incorpora noticias al ecosistema y unifica grupos/entidades. `osap-auth` añade
  `news_languages` (migración 0018) y el feed interno de suscriptores; `osap-api` añade
  `/api/v1/news`, la librería `src/osap/news_digest` y el cron de boletín; `osap-support`
  añade cuerpo HTML y `dedupe_key` a `CommunicationEvent` (migraciones 0003/0004); Chorus
  0.9.0 incorpora mensajería de grupo, sincronización de grupos de «Los amigos», edición de
  grupo, favicon/SEO y migración 009. Se mantienen IDs, slugs y URLs públicas. Punto de
  control: `v5.15.0` + `mantenimiento/5.15.x` en los cuatro repos. Evidencia: OSAP 939/2,
  auth 198, support 195, Chorus 42, ai_noticias 40, web 155, `tsc`/`mypy` limpios y prueba
  de un ciclo dry-run + cola + worker del boletín.

- **5.14.0 (B) — `osap-api` + `osap-auth`**: CRUD de entidades en el admin (crear/editar), rol de **gestor múltiple** en `entity_memberships.role` (migración 0015; los representantes actuales pasan a gestores) y página **Entidades** en el admin con asignación de gestores. La ficha de usuario separa “pertenece” de “gestiona”; Chorus reconoce a los gestores para crear grupos. Evidencia: auth 194 tests, osap-api 931, `tsc` y `mypy` limpios.

- **5.13.1 (C) — `osap-api`/web**: el refresco de `/composers` servía un HTML legado de
  osap-api (sin CSS/JS, fondo transparente); ahora nginx lo manda al SSR React, igual que
  la navegación desde el menú. El buscador superior ya no rellena el término desde
  `sessionStorage` (provocaba un desajuste de hidratación) y Enter lanza la búsqueda.
  Verificado: `/composers` carga `index-*.css/js`, “Bach” + Enter abre J. S. Bach; OMR
  responde 1.331 candidatos internos para “Bach”.

- **5.13.0 (B) — `osap-api`**: el visor de obras ofrece **Abrir en MuseEncore** y usa el
  visor/reproductor de Chorus (MuseEncore Viewer) en `/muse-viewer/`. Se añade
  `/api/v1/representations/{id}/download/{filename}` para conservar la extensión (MuseEncore
  deduce el formato por ella) y CORS restringido al origen de Chorus para esas descargas
  públicas. Verificado con `Ave verum corpus` (render y reproducción, también a 500 px).

- **5.12.1 (C) — `osap-api`**: corrige la búsqueda del índice cuando un recurso tiene
  `source_url` pero ninguna licencia reconocible (`KeyError` en `_row_to_candidate` que
  abortaba la búsqueda y dejaba «Licencia no indicada»). Se restaura además el
  `GRANT SELECT` de `osap_api` sobre `osap_storage`. Evidencia: test de regresión y
  búsqueda en producción con 322 representaciones y licencia.

- **5.12.0 (B)** — **administración de entidades**: `osap-auth` añade los endpoints admin
  para listar entidades, añadir/quitar pertenencias, aprobar/rechazar solicitudes y
  transferir la representación; `osap-api` los reenvía y la ficha de usuario del admin
  permite gestionarlos (con correo, tipo, estado y representante). Incluye el fix de
  Google `prompt=select_account` de 5.11.1. En `osap-videos` 0.5.2 (C) el raíl publicitario
  vertical usa el fondo cálido del sitio en vez del blanco del HTML de la creatividad.
  Evidencia: auth 193 tests, osap-api suite completa, `tsc --noEmit` y builds de ambas
  webs; desplegado el 2026-11-12.

- **5.11.1 (C) — `osap-auth`**: el login con Google fuerza el selector de cuenta
  (`prompt=select_account`), de modo que tras cerrar sesión no reutiliza la última cuenta.
  La web de administración de auth muestra las entidades del usuario (pertenece a /
  representa a, tipo, estado, correo y marca de representante). Evidencia: 14 tests de
  social, `tsc --noEmit` y build de la web de auth; desplegado el 2026-11-12 y verificado
  el `302` a Google con `prompt=select_account`.

- **5.11.0 (B)** — **preparación aditiva V6 (2026-11-12)**: `osap-storage` incorpora
  Resource/File con `storage_key`, migraciones 026–028 (aditivas), API `/api/v6` con feed
  `index-<works.id>` y extractor unificado de metadatos (tonalidad, créditos, ensembles,
  instrumentos, título limpio frente al crudo). `osap-api` añade la previsualización y el
  staging del índice V6 y la comprobación de estabilidad de URLs; se declara el tag OpenAPI
  `Workspace`. **No cambia el índice público, los IDs ni los slugs**.
  Evidencia: storage 583 passed/47 skipped, osap-api 930/2, auth 188, support 194, web 155;
  `ruff` y `mypy` limpios. Desplegado en producción el 2026-11-12 con mantenimiento:
  migraciones 026–028 aplicadas y mapeo ejecutado (602.283 Resources: 81.983 desde
  Representation, 254.035 standalone y 266.265 de referencia; 254.035 Files enlazados y
  254.049 con `storage_key`). Aceptación V6 **PASS**: 0 Works sin Resource, 0 Resources sin
  Work, 0 claves descuadradas, 14 PNG de administración excluidos. El índice público sigue
  en v1; el corte V6 queda pendiente. El bypass `?preview=<token>` se valida en nginx
  (302 a `/__osap_preview` + cookie `osap_preview=1`): la vista pública sigue en 503 y la
  de revisión en 200; un token incorrecto no abre la web.

- **5.10.4 (C)** — **página de obra en la búsqueda**: el índice adjunta `source_url` de
  storage (página CPDL/IMSLP) a cada representación, para que “ver la obra” no dependa del
  enlace de fichero. Solo `osap-api`.

- **5.10.3 (C)** — **filtros canónicos y compositor en el título**: los filtros de compositor
  y título usan claves canónicas (RISM «Mozart, Wolfgang Amadeus» ya no se separa del índice)
  y se extrae el compositor del título cuando la fuente lo marca anónimo
  («Ave Verum-Mozart-voces»). Pruebas `test_composer_order.py`. Solo `osap-api`.

- **5.10.2 (C)** — **compositor «Apellido, Nombre»**: canonicaliza el orden para que
  RISM/IMSLP («Mozart, Wolfgang Amadeus») compartan clave de agrupación con el índice
  («Wolfgang Amadeus Mozart») y sus representaciones se fusionen en una sola obra.
  Evita duplicados del mismo Ave Verum. Prueba `tests/osap/test_composer_order.py`.
  Solo `osap-api`.

- **5.10.1 (C)** — **ventana de búsqueda del índice**: eleva el límite de candidatos del
  índice de 400 a 2.000 para que las búsquedas amplias por título no excluyan obras válidas
  (Mozart «Ave verum» solo aparecía al buscar por compositor; faltaban CPDL/IMSLP/OMR).
  Prueba `tests/osap/test_index_search_window.py`. Solo `osap-api`.

- **5.10.0 (B)** — **correo de entidad, espacio de trabajo y licencias**:
  `osap-auth` añade el correo de contacto de la entidad (migración 0014, aditiva) y nuevos
  tipos; `osap-api` expone la fachada `/api/v1/workspace/library` (con el token del usuario)
  y resuelve la licencia desde storage (representación → obra) sin tocar el índice, además
  de mostrar autor/tipo/licencia por componente. Chorus **0.2.0** estrena login OIDC,
  biblioteca abrible/descargable, descarga para MuseScore y el editor con nombre de fichero
  y extensión correctos. Evidencia: auth 188 tests, osap web 155, Chorus 37, ai_publicidad
  53. Desplegado en producción el 2026-11-11: osap-api/auth/storage/support 5.10.0 (auth con migración 0014); Chorus 0.2.0 en https://chorus.openmusicrepository.com con servicio `chorus`, SQLite piloto y editor en `/muse/`. Verificados health, UI, editor y OIDC start; login con Google pendiente de prueba con una cuenta real.

- **5.9.0 (B)** — **entidades de usuario, teléfono y anuncios de pie**:
  `osap-auth` añade entidades agregadoras (coro, orquesta, grupo), teléfono voluntario y
  pertenencias N:M con aprobación del gestor (migraciones 0011–0013, aditivas y reversibles).
  `osap-api` reserva un hueco de 900×300 bajo el contenido y compone hasta cuatro anuncios
  200×200 de productos OSAP; `ai_publicidad` incorpora tarjetas compactas/verticales y el seed
  `scripts/seed_osap_footer_ads.py` con cuatro campañas independientes. Los satélites suben
  por separado: vídeos 0.5.1 (menú superior y raíl vertical) y blog 1.2.1 (menú, raíl y proxy
  `/ads/compose`). Evidencia: auth 184 tests, 19 tests web, `ruff` y `mypy` limpios; osap-api
  web 155 tests y `tsc --noEmit`; ai_publicidad 53 tests; vídeos 8 y blog 13 tests de plantilla.
  Desplegado en producción el 2026-11-10: los cuatro programas en 5.9.0, migraciones de auth
  0011–0013 y de storage/support aplicadas, salud OK. Vídeos 0.5.1 y blog 1.2.1 desplegados
  el mismo día; `ai_publicidad` 0.6.0 con cuatro campañas de pie activas.

- **5.8.0 (B)** — **identidad pública estable y compatibilidad de URLs antiguas**:
  `index_works.public_id` desacopla la URL del autoincremento; las URLs actuales
  `index-<n>` se conservan y las obras nuevas derivan su ID de la identidad de origen.
  El índice guarda IDs de origen estables para IMSLP (`pageid`), CPDL (`cpdlno`),
  PDMX (`works.id`) y Mutopia (URL). Se añaden aliases antiguos por `source_rep`,
  `source_url` y resolución determinista de ambigüedades, y el resolver devuelve 301 al
  `public_id` actual. Evidencia: `ruff`, `mypy`, tests SEO/listados (35) y suite backend
  (911; los fallos restantes son de entorno); smoke del indexador con `public_id` y
  `source_rep_id`; prueba de URL opaca 200 y de colisión de IDs con 301. Desplegado en
  producción: salud OK, **408.239** obras con `public_id` no nulo, **402.729** aliases
  antiguos y sitemap index 200 con 21 sitemaps de obras.

- **Blog 1.1.1 (B/C)** — **FAQ e imágenes en el blog**: botón FAQ con `details/summary` y
  `FAQPage` JSON-LD generado desde preguntas visibles; escalado visual de imágenes
  25/50/75/100%; conversión de JPEG/JFIF a WebP, límite de dimensión y conservación de
  GIF animados. Evidencia: `pytest tests` (8), `ruff` correcto, despliegue de `osap-blog`
  en producción con salud `1.1.1`, artículo público 200 y conversión WebP verificada;
  mantenimiento de OSAP activado y retirado. Alcance: `osap-blog` independiente; no cambia
  la versión del conjunto OSAP. La 1.1.1 corrige la inserción de FAQ anidadas al pulsar
  el botón dentro de un bloque existente.

- **5.7.9 (C)** — **login social directo**: el callback social sin contexto OIDC redirigía a
  `/auth/login` sin entregar tokens y parecía que la sesión no se había creado. Ahora crea la
  sesión y redirige a `/auth/account#access_token=…&refresh_token=…`; la SPA restaura la
  sesión. Evidencia: `pytest tests/test_social.py` (11) y despliegue de `osap-auth`.

- **5.7.8 (C)** — **enlaces de sesión desde vídeos**: OSAP abre su panel de login o
  registro con `?auth=login|register`; la app de vídeos enlaza ahí en vez de a una URL de
  auth que devolvía 403. Incluye «Cerrar ventana» en el aplicativo de vídeos, con vuelta a
  OSAP si el navegador no permite cerrar. Evidencia: `tsc --noEmit`, build SSR + SPA,
  despliegue de vídeos 0.2.1 y smoke de producción.

- **5.7.7 (C)** — **SSR de compositores con `work_id` numérico**: `fichaIdFor`/`asFichaId`
  convierten el id a texto antes de usar `startsWith`; evita el 500 y el reinicio en bucle
  de `osap-ssr` en compositores cuyo índice devuelve ids numéricos. Evidencia: la ficha
  `1281e6da…` responde 200, `tsc --noEmit`, build SSR + SPA desplegado y smoke ampliado.

- **5.7.6 (C)** — **acceso a vídeos desde Explorar**: tarjeta «Buscar vídeos» que abre la
  portada del aplicativo sin obra, autor ni voz. La búsqueda funciona; el voto queda oculto
  hasta abrir desde una representación. Evidencia: `tsc --noEmit`, test de `videosHomeUrl`,
  build SPA desplegado y `videos…/` responde 200 con el formulario de búsqueda.

- **5.7.5 (C)** — **redirecciones antiguas de obra**: `/obra/<id>` y `/obra/<id>/<slug>`
  resuelven el id y el slug canónicos y hacen un único 301 directo a `/obras/<id>/<slug>`
  esperado, sin cadena de redirecciones. No cambia el contenido ni el esquema. Evidencia:
  `pytest tests/osap/test_seo_router.py` (16), producción devuelve 301 directo a
  `/obras/index-494109/haydn-joseph-haydn` y `/obras/index-379679/qui-habet-...`.

- **5.7.4 (C)** — **SEO de idioma y canónicas**: las variantes `?lang=es|ca|fr|en|de` de
  compositores y obras son ahora autorreferentes, con `hreflang` para los cinco idiomas y
  `x-default`; las obras antiguas canonizan a su id de índice. Las rutas privadas/de consulta
  quedan fuera de `robots.txt`. Evidencia: canónica y 6 alternates en producción para
  `/composers/...?lang=en`, `/obras/121355` canoniza a `/obras/456780`, `tsc --noEmit`,
  `vitest` de SEO y smoke ampliado.

- **5.7.3 (C)** — **estilo y compartición de artículos**: se permite `<h1>` en el cuerpo
  (antes se eliminaba y el titular quedaba como párrafo), se centra la portada, la barra de
  compartir pasa al final del artículo y se añade un botón de Instagram que copia el enlace
  (Instagram no ofrece intención web) o usa la hoja nativa. Evidencia: `tsc --noEmit`, test de
  `sanitize_html` con `<h1>`, build SPA, artículo real con `<h1>`, `article-cover` y
  `share-instagram`, y smoke de producción.

- **5.7.2 (C)** — **error de publicación visible**: los errores de validación del blog
  (fecha/cuerpo/título) se muestran en un diálogo modal centrado, con cierre por botón,
  Escape o fondo. Corrige la pista visual que quedaba al final del formulario. Evidencia:
  `tsc --noEmit`, build SSR + SPA y chunk desplegado (`AdminAmigosBlogPage…` con
  `role="alertdialog"`).

- **5.7.1 (C)** — **publicar artículo**: el formulario del blog exigía título, fecha y cuerpo,
  pero solo avisaba «el título es obligatorio», y la fecha nacía vacía. Se prefija la fecha de
  hoy, se distingue el error de campos obligatorios y se muestra confirmación al guardar. No
  cambia contratos ni esquema. Evidencia: `tsc --noEmit`, build SPA y despliegue del bundle;
  incidencia observada: la petición de creación nunca llegó al servidor (no había fila ni POST).

- **5.7.0 (B)** — **vídeos en la descubierta de obras**: enlaces «Vídeos» al aplicativo
  externo `videos.openmusicrepository.com` desde el listado de obras, la ficha pública, las
  representaciones y los candidatos. La app conserva su versión propia **0.1.0** (preview
  técnica): búsqueda en YouTube, reproductor embebido y votos por representación/voz en MySQL.
  Incluye la resolución de ids legados de storage (`/obras/121355` → `index-456780`), las
  acciones OMR Ver/Descargar/Abrir centralizadas y el build/deploy de SSR + SPA.
  - Evidencia: producción `/obras/121355` 200 con Humoresque y 2 enlaces de vídeo; compositor
    Dvořák con **158** enlaces; app `videos…/health` 200 y búsqueda real con 15 resultados;
    `tsc --noEmit`, `vitest` (5 tests de enlaces/representaciones), build SSR + SPA y
    `deploy_all` actualizado; mantenimiento desactivado tras verificar.
  - Alcance: `osap-api` (web + resolución de ids) + aplicativo externo `osap-videos`; versión
    del conjunto 5.7.0 en los cuatro programas.

- **5.6.0 (B)** — **ficha de obra rediseñada**: una sola caja con pestañas
  **Resumen / Evidencia / Proveedores**; fieldsets de **Datos de la obra** (compositor,
  atribución, catálogo, año, tonalidad, época, descripción), **Características** (duración,
  compases, páginas, partes, complejidad, licencia, géneros, tags, instrumentación),
  **Ensembles** y **Estadísticas** (actualización, representaciones, proveedores, accesos,
  votos); lista de **Representaciones** con proveedor, formato y enlaces Ver/Descargar/Web.
  Los campos que el índice público aún no expone se muestran como «—» (pendiente de mapear
  el trabajo del índice con el registro rico de osap-storage). Sin cambios de esquema.
  - Evidencia: SPA `tsc --noEmit` + build OK; `check-versions` **5.6.0** OK; despliegue con
    mantenimiento y verificación por `?preview`.
  - Alcance: `osap-api` (frontend) + versión del conjunto.

- **5.5.0 (B)** — **«Los amigos»** (sección nueva): grupos de agrupaciones musicales con
  categoría/tipo (`coral` hoy, aditivo), **membresías y permisos por grupo**, artículos con flujo
  editorial (borrador/pendiente/publicado/retirado y **publicación directa o moderada por
  grupo**), recursos (vídeo YouTube + foto), **especialización por tipo** (`amigos_coral_details`:
  formación, lugares de actuación, repertorio, idiomas…), **campos comunes de grupo** (web, email,
  logo, redes) y **mantenimiento en Admin → «Los amigos»** (listado con búsqueda/orden por columna
  y acciones ver/editar/baja + alta y miembros). Páginas públicas **SSR** de coral y artículo
  (metadatos `og`/`twitter` + sitemap) con URL estable, rediseñadas con el Design System de la app.
  - Incluye además, ya aplicados: corrección de los *gates* nginx de `osap-auth`/`osap-storage`
    (5.3.0) y el **alta de obras** del panel de `osap-storage`.
  - Incluye además la **ficha pública y administración** de esta entrega:
    `GET /composers/{id}/index-works`, enlaces «Ficha» desde búsqueda y compositor, ficha de
    obra con todos los datos del índice y proveedores, ficha de compositor en fieldsets,
    correcciones solo con sesión, bloque de «buscar mejores» solo con ≥2 ficheros accesibles,
    etiquetas «Ver»/«Descargar», email verificado en el listado de admin y nickname propuesto
    desde el nombre en el onboarding. El código del SSR React (`web/ssr`) queda incluido pero
    **no se despliega**: nginx sigue sirviendo las fichas con osap-api (Jinja).
  - Evidencia: `pytest tests/osap` **913** OK; `ruff` + `mypy` (347 ficheros) OK; SPA
    `tsc --noEmit` y **148** tests OK; web de auth `tsc` + build OK; `check-versions` 5.5.0
    OK; migración aditiva (`script/migrate_amigos_schema.py`, dry-run) en la BD `osap-api`.
  - Alcance: `osap-api` + `osap-auth` + `osap-storage` (+ versión del conjunto).

- **5.4.0 (B)** — **SEO técnico**: datos estructurados site-wide (`Organization` + `WebSite`,
  junto a los `MusicComposition`/`Person`/`BreadcrumbList` ya existentes en las páginas de
  entidad), **hreflang** (`?lang=` + `x-default`), **robots.txt** con bloqueo de rutas internas
  (crawl budget) y **Core Web Vitals** (preload del fondo LCP + **code-splitting por ruta**;
  bundle inicial ~457 kB vs >600 kB).
  - Evidencia: `robots.txt` con Disallows; JSON-LD `Organization`/`WebSite` en `/` y en las
    páginas de entidad; `hreflang` es/x-default en `/obra`; frontend **129 tests** OK; build sin
    warning de chunks.
  - Alcance: `osap-api` (+ versión del conjunto).

- **5.3.0 (B)** — **protección de acceso** a los servicios técnicos (`auth`, `support`,
  `storage`): sus vhosts solo aceptan peticiones **desde la app** (referer/origin
  `openmusicrepository.com`) o **del propio servidor** (M2M, vía `CF-Connecting-IP`/IP interna);
  el resto (acceso directo/externo) recibe **403**. Exentos: `/.well-known` (ACME/discovery),
  callbacks OAuth y el login vía app. Vhosts versionados en `deploy/`.
  - Evidencia: `auth`/`storage` directo → **403**; con Referer de app → **200**; discovery OIDC
    → **200**; authorize con referer app → responde la app (400 por faltar parámetros);
    M2M `app→storage` (`/api/v1/composers`, health) → **200**; app → **200**.
  - Alcance: `osap-auth` + `osap-support` + `osap-storage` (+ versión del conjunto en `osap-api`).

- **5.2.0 (B)** — novedades, identidad del índice, firma de correos y **eliminación del tronco
  legacy CPDL**.
  - `osap-api`: **IndexNow** como paso del reindexado (`seo/indexnow.py`, `script/indexnow.py`,
    `rebuild_index.py --indexnow`, clave `web/public/osap-indexnow-2026.txt`); endpoint
    **`GET /api/v1/works/recent`** y portada «últimas novedades»; **rutina semanal**
    `script/weekly_novelties.py` (import → normalize → index → IndexNow) + units systemd;
    **guard de números** en el matcher del índice (`_tokens_subset`) y reconciliadores IMSLP
    (`fix_imslp_rep_dupes.py`, `reconcile_imslp_reps.py`); `resolve_index_composers`/
    `finalize_index_identity` parametrizados por BD (`--db-omr`/`--db-api`).
  - `osap-storage`: import de metadatos IMSLP (`scripts/import_imslp_works.py`, migración
    **`024_works_source_url.sql`**); normalización/identidad de personas en la rutina;
    **DROP** de `cpdl_editions`/`cpdl_edition_files`/`cpdl_edition_persons` (espejo legacy de
    `representations`/`works_resources`) y **retirada de su superficie** en el CRUD admin.
  - `osap-auth`: **firma común de los correos** con la base de la plataforma (`site_base_url`),
    sustituyendo el dominio técnico de auth.
  - Documentación: `docs/osap/scripts.md` actualizado.
  - Evidencia: suites **api 839 / auth 166 / storage 522** OK; `ruff`/`mypy` limpios; smoke en
    Prod (health ok, IndexNow 200, `/works/recent` 200, obra SEO 200); backups de datos en
    `/home/ocw/backups/`. **B**: la eliminación de `cpdl_editions*` es de tablas **legacy sin
    dependencias** (espejo ya sustituido; su única superficie, el CRUD admin, era de datos
    muertos) → cambio **compatible**.
  - Alcance: `osap-api` + `osap-storage` + `osap-auth` (+ versión del conjunto en `osap-support`).

- **5.1.8 (C) — `osap-api`**: completa los documentos legales — transferencias (Cloudflare/Google
  acogidos al EU-U.S. DPF; OVH/Raiola en el EEE), criterios de conservación, cookies necesarias
  (**verificado: OSAP no establece cookies propias**) y duraciones de GA4 (`_ga` y
  `_ga_<ID>` = 2 años).
- **5.1.7 (C) — `osap-api`**: Aviso legal y Política de privacidad con el **NIF del titular**
  (`38474364X`).
- **5.1.6 (C) — `osap-api`**: **documentos legales** (Aviso legal `/aviso-legal`, Privacidad
  `/privacidad`, Cookies `/cookies`) con enlaces en el pie, y **gestor de consentimiento de
  cookies** (aceptar todas / rechazar no necesarias / configurar, persistencia local y enlace
  permanente «Configurar cookies»). **Google Analytics ya no se carga sin consentimiento**
  (gtag.js se inyecta dinámicamente; `send_page_view:false` para evitar duplicados).
- **5.1.4 (C) — `osap-auth`**: `terms_url`/`privacy_url` por defecto apuntan a los documentos
  legales de la app (`/aviso-legal`, `/privacidad`).
- **5.1.5 (C) — `osap-api`**: admin de usuarios — listado con **estado on/off**, acciones con
  **iconos** (ver/editar/reconocimientos/baja) y columnas **rol más alto** + **visibilidad**;
  se retira la entrada de menú **"Reconocimientos"** (la gestión ya vive en la ficha del usuario).
- **5.1.4 (C) — `osap-api`**: al **conceder/revocar un reconocimiento**, osap-api notifica a
  osap-auth (best-effort) para que envíe el email al usuario; la ruta de revoke pasa `user_id`.
- **5.1.3 (C) — `osap-auth`**: aviso por email al usuario cuando el admin le concede/retira un
  reconocimiento (`POST /auth/admin/users/{id}/recognition-notification`).
- **5.1.3 (C) — `osap-api`**: sustituye la etiqueta **Google Tag Manager** (`GTM-WR6VXCFD`) por
  **GA4 gtag.js** (`G-8QXVPF8VP0`); los eventos del SPA (`page_view`, `search`) se envían con
  `gtag('event', …)`.
- **5.1.4 (C) — `osap-storage`**: mantenimiento de `works` (admin HTML `/admin/works`) —
  **quita `person_id`** del formulario, `attribution_type` como **select** (ANONIMA/TRADICIONAL/
  POPULAR/ATRIBUIDA), y **géneros/instrumentos** como **multi-select** contra sus catálogos
  (nunca CSV); se añade editor de **`works_person_roles`** (compositor/artista y roles).
- **5.1.3 (C) — `osap-storage`**: aceptar una propuesta de **atribución IA** es **idempotente**
  si la relación `(obra,persona,rol)` ya existe (antes el `INSERT IGNORE` con rowcount 0 hacía
  rollback y la propuesta quedaba pendiente → parecía que "Aceptar" no hacía nada).
- **5.1.2 (C) — `osap-storage`**: `PopulateComposers` crea personas **ocultas** (`visible=0`;
  un compositor sin obras no debe ser público) y `create()` respeta `visible`. Fix de datos:
  1602 personas `active` sin obras pasadas a `visible=0` (Dev y Prod).
- **5.1.2 (C) — `osap-api`**: el enlace del admin de **reconocimientos** usa la base pública
  `support_web_base` (`https://support.openmusicrepository.com/support-api`) en vez de la interna
  `127.0.0.1:8300` (que el navegador no alcanza). Vhost de support habilitado en Prod.
- **5.1.1 (C) — `osap-storage`**: `count()` de personas/compositores ya no genera SQL inválido
  cuando `include_all`+`visible=all` sin filtros (`WHERE` vacío → `1=1`). Arreglaba el 500 del
  "Maestro personas" del admin.
- **5.1.1 (C) — `osap-support`**: al **re-conceder** un reconocimiento revocado (p. ej. FOUNDER)
  se **reactiva la misma fila** (`uq user+project+type`) en vez de dar `RecognitionConflictError`;
  `grant_recognition.py`.
- **5.1.2 (C) — `osap-auth`**: **gate legal/onboarding en el flujo de autorización OIDC**: no se
  emite el `code` sin onboarding (`OnboardingRequiredError` en `CompleteAuthorizationUseCase`);
  `/auth/authorize/complete` → `409 onboarding_required` (el login embebido va al onboarding y
  reanuda); el callback **social** sin onboarding redirige al onboarding con los tokens en el
  fragmento + contexto OIDC. Incluye la **edición de 
ickname`** en el admin de usuarios.
- **5.1.1 (C) — `osap-auth`**: **aviso por email** al usuario cuando el admin le asigna el 
ickname`
  (best-effort); incluye el soporte de 
ickname` en el update admin.
- **5.1.1 (C)** — `osap-api` **en solitario** (decisión explícita: es cambio de SPA/admin, no se
  comparte con el resto de programas).
  - Diseño público: fondo de partitura en el área derecha con **`--bg` en `header`/`main`/`footer`**,
    tesela **tenue** (capa translúcida del color base), menú de admin con fondo `--bg`.
  - Listado de compositores: **filtro de revisión solo para admin**, `review_status` fuera de la
    vista pública, y **
acionalidad · birth–death`**.
  - Admin: **edición de 
ickname`** de usuario.
  - Alcance: `osap-api`. Evidencia: suite osap-api 817, ruff/mypy limpios; smoke en Prod.
- **5.1.0 (B)** — modelo canónico de formaciones vocales (`osap-storage`) y contexto de formación
  en representaciones.
  - `canonical_ensemble()`: función única (alfabeto S/MZ/A/CT/T/BAR/B, **idempotente por punto
    fijo**) reutilizable por importación y búsqueda; catálogo `ensembles` materializado
    (`ensembles_code = id_canonico`) + `ensembles_aliases` (1085) preservando los 1374 códigos
    originales; `ensemble_voices` reconstruido.
  - `representations.representations_ensemble_code` + `representations_voice_signature`
    (firma **derivada**, no fuente de verdad) y derivación por `canonical_ensemble` en la
    importación CPDL.
  - Migraciones **aditivas** `022_ensembles_aliases.sql` y `023_representations_ensemble_code.sql`.
  - Alcance: `osap-storage` (principal) + versión del conjunto. Evidencia Dev: validación con
    **0 discrepancias**; suite storage 517; validación Prod al cierre.
- **5.0.0 (A)** — entrega coordinada con **esquema destructivo** y modelo de aportaciones.
  - **osap-storage**: migración **021** → `DROP COLUMN persons.persons_biography_updated_at`
    (redundante; la biografía se refleja en `persons_updated_at`). Canonicalización del voicing
    CPDL (`canonical_code`) y depuración de personas/roles (material de auditoría en `_externo/`).
  - **osap-api**: migración de **aportaciones** (`contributions`, `contribution_relations`,
    `contribution_events`, `contribution_artifacts`, con `payload_json`); operaciones reales
    `create_work`, `add_representation` y `add_resource` (con materialización en storage) y
    «Mi actividad».
  - **osap-auth**: **0009** onboarding + aceptación legal versionada (nickname, ToS, privacidad)
    y **0010** consentimiento público de nickname; M2M de usuarios públicos.
  - **osap-support**: M2M por proyecto, mantenimiento web propio y reglas de concesión de
    reconocimientos.
  - Incluye en el conjunto la capa SEO pública + sitemap (4.3.0).
  - Punto de control previo: tag `v4.2.2` + rama de mantenimiento `release/4.x` (línea anterior).
  - Alcance: los cuatro programas. Evidencia: tests `osap-api` 816 (ruff+mypy limpios), `osap-auth`
    158, `osap-support` 193, `osap-storage` 477 (47 skipped); en Prod, migraciones `0009`/`0010`
    (auth) y `021` (storage) aplicadas, tablas de aportaciones creadas; los cuatro servicios
    `active` con health `ok`; rutas nuevas publicadas y `401` sin sesión; `app` 200 con
    mantenimiento OFF.
- **4.3.0 (B)** — capa pública SEO: `osap-api` sirve HTML server-rendered de `/compositor/{id}/{slug}`
  y `/obra/{id}/{slug}` (title/description/canonical, `<h1>`, JSON-LD `MusicComposition`/`Person`/
  `BreadcrumbList`, enlaces internos y 301 al canónico; 404 HTML 
oindex`), **sitemap dinámico**
  (`/sitemap.xml` + `/sitemaps/works-N.xml|persons-N.xml`) y, en la SPA, `useSeo` con
  
oindex` en rutas internas. Infra: nginx/`.htaccess` proxya las rutas SEO. Compatible; alcance:
  `osap-api` (backend + SPA) + nginx. Evidencia: 732 tests backend, 99 frontend, smoke E2E local y
  en producción. Dependencia nueva: `Jinja2`.
- **4.2.2** — admin: "Dar de baja" **anonimiza** la cuenta (incluye pendientes de verificar)
  y se corrige que `users.email_lookup` no se persistía en el `ON DUPLICATE` (la baja no
  liberaba el email y el cambio de email no surtía efecto). Web de osap-auth: favicon y
  build/despliegue integrados en `deploy_all`.
- **4.2.1** — correos transaccionales de identidad en osap-auth: implementado el envío por
  SMTP (`[smtp]`/`OSAP_AUTH_SMTP_*`) para verificación de email, reenvío y recuperación de
  contraseña (antes solo se generaba el token, **sin enviar**). Verificado E2E en producción
  (registro → correo → `verify-email`).
- **4.2.0** — funnel de acceso y contribución: `funnel_events` append-only
  (`limit_reached`/`registered`/`membership_activated|lapsed`/`promotion_applied|reverted`),
  promoción donor materializada como `user_quota_overrides` por reconciliación M2M **pull**
  con osap-support (cada 15 min vía `osap-reconcile-membership.timer`), revocación
  administrativa que no resucita en el mismo periodo, y métricas derivadas. Corrección del
  cableado de `service_audience` en osap-support (`aud=osap-support` para tokens M2M).
  Colaboradores: las altas de usuario enlazan a la pantalla de registro de osap-auth.
- **4.1.0** — cuota de descargas OMR (planes 10/100/1000, excepción por usuario con
  vigencia, auditoría `download_usage`), gateo de `download_representation` y
  `/api/v1/omr/download`, cierre del bypass de storage (`/api/download` exige
  `storage:read`) y panel de administración de cuotas/estadísticas.
- **4.0.0** — entrega coordinada: modelo de datos nuevo de `osap-storage`
  (`persons`, voicings→ensembles; migraciones 006–008), identidad de recurso en el índice
  de `osap-api` (`source_rep_id`/`resource_id`, `person_id`), formatos CPDL ampliados y
  editor de relaciones de obra; despliegue de los 4 programas.

## Operaciones registradas

### Blog OSAP 1.5.1 — selección de imágenes en el editor (2026-12-12) — CERRADA

- Un clic sobre una imagen la marca con contorno y la deja seleccionada; «Alt»,
  alineación y tamaño usan esa selección. La imagen recién insertada queda
  seleccionada automáticamente. Evidencia: 31 tests; `health=1.5.1`; assets del
  editor 1.5.1 con `editor-image-selected` y el manejador de clic.

### Blog OSAP 1.5.0 — editor estable y login directo (2026-12-12) — CERRADA

- Editor: barra de formato sticky, contenido con scroll interno (evita perder la
  primera línea), ajuste de palabras largas, `alt` editable al insertar o con el
  botón «Alt», y separación clara entre «Enlace» (texto seleccionado) e «Imagen URL».
- Login propio del blog en `/login` con correo/contraseña de OSAP (auth), sesión y
  refresh propios; la cabecera muestra «Entrar» y mantiene «Entrar con OSAP» como SSO.
- Evidencia: 31 tests; `health=1.5.0`; portada con `href="/login"`; `/admin` 303 a
  `/login`; POST inválido devuelve 401 con mensaje de credenciales; CSS/JS del editor
  con scroll, `overflow-wrap` y `alt` servidos.

### Blog OSAP 1.4.0 — escritorio y acceso editorial (2026-12-12) — CERRADA

- `/admin` y sus subpáginas redirigen a `/login` si no hay sesión; el botón
  «Entrar con OSAP» usa el SSO/handoff de auth y vuelve al **escritorio** `/admin`.
- El 403 queda solo para cuentas autenticadas sin rol; `editor.roles` en producción
  pasa de `[]` (fail closed, bloqueaba a todos) a `["admin", "editor"]`.
- Escritorio con contadores (publicados/programados/borradores/pendientes), tabla de
  artículos con editar/ver/borrar y comentarios pendientes. Nueva `/admin/comments`
  con filtros por estado y aprobar/rechazar/borrar. El borrado de artículos elimina
  comentarios y revisiones en cascada.
- Evidencia: 31 tests; `health=1.4.0`; `/admin`, `/admin/new` y `/admin/comments`
  devuelven 303 a `/login`; `/login` 200 con «Entrar con OSAP»; roles cargados.
  Config de producción en modo 600.

### Blog OSAP 1.3.0 — editor y publicación programada (2026-12-12) — CERRADA

- **Editor**: añadidos tamaño de letra y color (con «quitar formato») al editor
  existente de negrita, cursiva, títulos, listas, enlaces, FAQ e imágenes. El
  saneador ya conserva `color`, `font-size` y alineación con listas blancas.
- **Programación**: fecha y hora locales (`Europe/Madrid`) en el panel, botones
  «Guardar borrador», «Publicar ahora» y «Programar»; estado «programado» en la
  lista de administración. La visibilidad se calcula en cada consulta, sin cron:
  portada, búsqueda, archivo, relacionados, feed y sitemap usan `LIVE_SQL`
  (`published_at <= UTC_TIMESTAMP()`); los artículos antiguos con fecha nula
  siguen visibles.
- **Evidencia**: 30 tests; despliegue `health=1.3.0`; artículo programado de
  prueba oculto en portada/enlaces, feed y sitemap y 404 en su URL directa
  (fila eliminada después). Sin cambios de esquema.

### Chorus 0.16.4 — despliegue de producción (2026-11-24) — CERRADA

- **Alcance:** UI de Chorus («Mi Trabajo» con grupos y proyectos, biblioteca bajo
  «Trabajar con partituras», selector de trabajo activo y corrección del render de
  preparación), cliente M2M de servicio y migración de la base de datos.
- **BD:** `osap_chorus` legacy (19 tablas, baseline `mysql_schema_v1`) → esquema 0.16.4
  (37 tablas, 33 migraciones) mediante reconstrucción 001–043 y copia de datos
  (1 grupo, 1 miembro, 2 citas, 2 borradores, 1 espacio). Backups:
  `/home/ocw/backups/20261124-173232` (BD legacy + código) y
  `/home/ocw/backups/20261124-174126` (snapshot del esquema nuevo).
- **M2M:** cliente `8fef8e81-7ab4-4a16-b8ed-c533c3386bdc` (`auth:read_public_names`,
  audiencia `osap-auth`) en `osap_auth`; claves `[auth] m2m_*` en el `osap.toml` de
  Chorus (modo 600).
- **Dependencia:** `sqlparse` pasa a dependencia de ejecución y se instaló en el venv
  de producción.
- **Verificación:** `chorus.service` activo, `/health` ok, web pública 200 con assets
  `0.16.4`, `/api/v1/spaces` 401 sin token y lookup M2M 1/1.
- **Rollback:** dump y tar de código en `/home/ocw/backups/20261124-173232`; la base
  nueva se conserva como `osap_chorus_new`.

### SEC-A — Rotación de la clave JWT de osap-auth (2026-09-28) — CERRADA

- **Motivo:** la clave de firma JWT de producción era **la misma que la de desarrollo**, con
  el mismo `kid` (`osap-auth-v1`).
- **Cambios de código asociados:**
  - W1 (osap-api): verificación real de firma RS256 + JWKS por `kid` + `token_issuer`
    (`f0090ee`, `ca887d1`).
  - osap-auth: JWKS multi-clave por `kid` (`c0621c2`) y carga de `jwt_kid` desde YAML
    (`0b45d06`).
  - osap-storage: selección de clave de verificación por el `kid` de la **cabecera** JWT
    (`ac7b25c`).
- **Rotación:** nueva clave `osap-auth-v2` firmando; `osap-auth-v1` publicada como
  `previous_public_keys` (solape). Reinicio coordinado de osap-api/storage/support para
  refrescar sus cachés JWKS.
- **Cierre:** tras `access_token_ttl + skew` (930 s) se retiró `osap-auth-v1`.
- **Verificación final:** JWKS → **solo `osap-auth-v2`**; token v2 aceptado y **v1 rechazado**
  en osap-api (200/401), osap-storage (200/401) y osap-support (200/401); token forjado → 401
  en osap-api; los cuatro servicios activos y sanos.
- **Backups con la clave antigua: CONSERVADOS** (reversibilidad) hasta la fase de
  permisos/credenciales:
  - servidor: `osap-auth/config.yaml.sec-a-backup-20260928-181811`,
    `osap-auth/config.yaml.a4-smtp-backup-20260928-182411`;
  - local: `osap-auth/config.production.yaml.sec-a-backup-20260928-182431`.
- **Desviación registrada:** al desplegar el código de osap-auth, A4 (SMTP obligatorio en
  producción) impidió el arranque; se configuró SMTP **reutilizando temporalmente el de
  osap-support** para restaurar el servicio. La separación/rotación de esa credencial queda
  pendiente en su fase.

### SEC-B — Separación/rotación de la credencial SMTP — DIFERIDA (aceptada)

- **Decisión (2026-09-28):** se acepta temporalmente **compartir la misma cuenta SMTP**
  (`support@openmusicrepository.com`, Raiola Networks) entre `osap-auth`, `osap-support` y
  los entornos dev/prod.
- **Motivo:** rotarla afecta a consumidores del buzón fuera de los servicios y requiere
  acceso al panel de Raiola, que no está disponible en esta fase.
- **Riesgo aceptado:** credencial SMTP única y reutilizada.
- **Pendiente en la fase de credenciales/permisos:** crear credenciales distintas por servicio
  (buzones o app passwords), rotar `support@` y eliminar la reutilización dev/prod.
- **No se modificó ninguna configuración.**

### SEC-C — Identidades de BD por servicio (2026-09-28) — CERRADA

- **Antes:** los cuatro servicios usaban `osap@localhost` con `ALL PRIVILEGES` sobre las
  cuatro bases (sin aislamiento, misma contraseña).
- **Nuevos usuarios, uno por servicio y limitado a su base:**
  - `osap_api` → `SELECT, INSERT, UPDATE, DELETE, CREATE` sobre `osap_api` (el `CREATE` es
    necesario por el DDL en runtime de `analytics_*`).
  - `osap_auth`, `osap_storage`, `osap_support` → DML + `CREATE, ALTER, DROP, INDEX,
    REFERENCES, CREATE TEMPORARY TABLES, LOCK TABLES` sobre su base (requerido por sus
    migraciones/Alembic).
- **Credenciales efectivas:** auth y storage en `config.production.yaml`, support en
  `osap.production.toml`, api en el drop-in de systemd
  `osap-api.service.d/override.conf` (se vaciaron las credenciales obsoletas de
  `osap.production.toml`). Backups `.sec-c-backup-*`.
- **Verificación:** matriz de aislamiento (cada usuario accede solo a su base; las otras tres
  **denegadas**), operaciones reales por servicio (auth login → 401 con lectura a BD,
  storage search → 200, support membership → 200, api analytics → 200) y los cuatro
  servicios `active`.
- **Revocación:** retirados los grants de `osap@localhost` sobre las cuatro bases y usuario
  **eliminado**. Evidencia pre-cambio en
  `/home/ocw/openmusicrepository.com/sec-c-shared-user-grants.txt`.
- **Post-revocación:** los cuatro servicios siguen `active` con operaciones OK; `osap` ya no
  existe ni tiene grants.
- **Fuera de alcance (acordado):** separar usuario runtime DML / usuario de migración DDL.

### SEC-D — Rotación de client secrets de osap-api (2026-09-28) — CERRADA

- **Secretos:** `OSAP_SERVICE_CLIENT_SECRET` y `OSAP_ADMIN_CLIENT_SECRET` (drop-in
  `osap-api.service.d/env.conf`) y `OSAP_OIDC_CLIENT_SECRET` (drop-in `oidc-secret.conf`).
  No había duplicación dev/prod.
- **Consumidores:** SERVICE → `osap-auth` client_credentials (`storage:read/write`); ADMIN →
  client_credentials (`storage:admin`); OIDC → `authorization_code` (login de usuario).
- **Almacenamiento del hash en osap-auth** (`service_clients` / `oauth_clients`),
  verificado con **`HmacTokenHasher`** (HMAC-SHA256 + `token_hmac_pepper`), no Argon2.
  Sin dual-secret → **rotación coordinada sin solape**; impacto acotado (emisión de token
  M2M / logins nuevos).
- **Método (uno a uno, SERVICE → ADMIN → OIDC):** generar secreto; calcular hash con
  `HmacTokenHasher(pepper)`; `UPDATE` del `client_secret_hash` del cliente concreto; backup
  del drop-in; actualizar el drop-in; `daemon-reload` + reinicio de osap-api; verificar
  **nuevo** y **antiguo**.
- **Verificación:** SERVICE token 200 + `storage:read` 200 y antiguo 401; ADMIN token 200 +
  `storage:admin` 200 y antiguo 401; OIDC nuevo → `invalid_grant` (cliente autenticado),
  antiguo → `invalid_client`. Los cuatro servicios `active`; health api/auth/storage 200;
  `api persons` 200.
- **Backups conservados:** `env.conf.sec-d-backup-*`, `env.conf.sec-d-admin-backup-*`,
  `oidc-secret.conf.sec-d-backup-*`.
- **Nota operativa:** el primer intento de SERVICE calculó el hash con Argon2 (incorrecto);
  corregido en la misma ventana usando `HmacTokenHasher`.
- **Fuera de alcance (acordado):** filas heredadas de `service_clients`.

### SEC-E — Rotación de credenciales externas · R2 (2026-09-29) — CERRADA

- **R2 (Cloudflare):** token S3 del bucket `osap-storage` (account `649d3187e49cf9ee8dbbc2b0c22d2f4e`),
  consumido por `osap-storage` (cliente S3 boto3). Sin duplicación dev/prod.
- **Rotación con solape** (R2 admite varios tokens): token nuevo configurado en
  `osap-storage` (local `config.production.yaml` y prod `config.yaml`) y servicio
  reiniciado. Verificado `put/get/delete` y **lectura de objetos reales** del bucket;
  el token antiguo seguía válido (solape). Revocado en Cloudflare → el **antiguo queda
  rechazado** (`Unauthorized`) y el **nuevo sigue operativo**; storage `active` y
  `health` con `repository: true`.
- **Evidencia:** token antiguo `access_key` hash `4b19f6b641` / `secret_key` hash
  `3e3523fdc6`; fecha de rotación 2026-09-29.
- **Backups conservados:** servidor `config.yaml.sec-e-r2-backup-…` y
  `config.yaml.sec-e-r2-switch-…` (600); local `config.production.yaml.sec-e-r2-backup`.
- **Alcance cerrado:** solo se rotó R2. MusicBrainz, PayPal (live) y social
  Google/GitHub se **dan por buenos sin rotación** (decisión: no se consideran expuestos).
- **Fuera de esta entrega:** SEC-F (permisos 664→600/640 y secretos inline de systemd →
  `EnvironmentFile`) y SEC-G (peppers/AEAD).

### SEC-F — Permisos y secretos inline de systemd

#### F.1 — Permisos de ficheros con secretos (2026-09-29) — HECHO

- Ficheros con secretos pasados a **600** (antes `644`/`664`): `osap-api/osap.toml`
  (+ `.bak_20260823`, `.seo-backup-…`), `osap-storage/config.yaml` y
  `config.production.yaml`, `osap-support/osap.toml`,
  `/etc/systemd/system/osap-api.service.d/override.conf` y backups `.sec-*` en el servidor.
- Verificado: **ningún** fichero con secretos legible por grupo/otros
  (`find … -perm /037` sin resultados); los cuatro servicios `active` y health OK
  (api 200, auth 200, storage 200).

#### F.2 — Secretos inline de systemd → EnvironmentFile (2026-09-29) — HECHO

- Movidos a `/etc/openmusicrepository/osap-api.env` (directorio `700`, fichero `600`):
  `OSAP_API_DB_PASSWORD`, `OSAP_ADMIN_CLIENT_SECRET`, `OSAP_SERVICE_CLIENT_SECRET`,
  `OSAP_OIDC_CLIENT_SECRET`.
- Añadido `EnvironmentFile=/etc/openmusicrepository/osap-api.env` al unit y **eliminadas**
  las líneas de secreto de los drop-ins (y el stub `oidc-secret.conf`).
- Verificado:
  - **entorno efectivo idéntico** antes/después (`/proc/<pid>/environ` por clave),
  - **sin secretos** en los ficheros activos del unit/drop-ins,
  - backups con secretos movidos a `/etc/openmusicrepository/backups` (dir `700`, ficheros `600`),
  - los cuatro servicios `active`; api health 200; `persons` (M2M SERVICE) 200.

### SEC-G — Rotación de peppers/AEAD (2026-09-29) — PROD HECHO

- **Claves:** `email_hmac_pepper` (`users.email_lookup`), `email_aead_key_b64`
  (`users.email_cipher`, AES-256-GCM) y `token_hmac_pepper` (hashes de `tokens`,
  `sessions`, `authorization_codes`, `service_clients`, `oauth_clients`).
- **Estrategia:** one-shot con `osap-auth` detenida brevemente (sin key-ring; 20 usuarios).
- **Pasos:** backup (`mysqldump` de las tablas + config en `/root/sec-g-backups-…`);
  migración de 18 `users` (descifrado con AEAD antiguo → `email_lookup`/`email_cipher`
  nuevos, `key_version=2`); re-hash de los client secrets **conocidos** (SERVICE, ADMIN,
  `243ae…`, oauth `osap-api`) con el `token_hmac_pepper` nuevo. Config (`config.yaml`, 600)
  con las claves nuevas y reinicio.
- **Efectos conocidos:** sesiones/tokens/códigos existentes quedan inválidos → **re-login**;
  los clientes `81c78ac9…` (support:ingest) y `f9152dd9…` quedan invalidados (secretos
  desconocidos → no re-hasheados; sin uso en la auditoría).
- **Verificación:** 18/18 consistentes; 0 lookups casan con el pepper antiguo; el AEAD
  antiguo no descifra; SERVICE/ADMIN/`243ae` emiten token **200** y storage read/admin **200**;
  OIDC → `invalid_grant` (cliente autenticado); 4 servicios `active`; health 200; `persons` 200.
- **Hashes de claves:** antiguas `5d56bf2118`/`4992416e4d`/`8242108c37`; nuevas
  `2ece7e8afe`/`4016ee1ace`/`7d7445ad43` (solo hash, sin valores).
- **Incidencia:** el primer intento falló por los nombres de variable de los client ids
  (están en el drop-in); el rollback requirió restaurar `users` desde el dump y se reintentó
  con éxito.
- **Dev:** conserva **claves propias** (las antiguas, que producción ya **no** usa) → se
  elimina la reutilización dev/prod. Los datos de dev se migraron y se **revirtieron** para
  dejarlo consistente con su `osap-auth` en marcha (el proceso de dev no era reiniciable
  desde esta sesión); consistencia verificada (13/13) y health 200.






