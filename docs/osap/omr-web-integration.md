# Integración Web OSAP ↔ `osap-omr` ↔ MuseEncore

**Estado:** VIGENTE, contrastado con `src/osap/api/http/omr.py` y `web/src/pages/ConvertPdfPage.tsx` (2026-12-22).
**Alcance:** Taller OMR de la web de OSAP: conversión PDF → MusicXML, carga directa de MusicXML/MXL, revisión musical, corrección compás a compás, adaptación/transposición, ensayo con audio y vídeo, y aportación al catálogo.

> Los documentos antiguos que describían tablas de reputación, `user_omr_reputation` o revisión entre pares ya **no** representan el circuito implementado. El resultado OMR se envía al circuito único de `contributions` y lo revisa la administración; no se publica automáticamente.

---

## 1. Arquitectura y piezas

| Pieza | Ubicación | Papel |
|---|---|---|
| Página del taller | `web/src/pages/ConvertPdfPage.tsx` (ruta `/convertir-pdf`) | Interfaz de dos columnas: configuración/historial a la izquierda y estudio por pestañas a la derecha. |
| API OMR | `src/osap/api/http/omr.py` | Fachada autenticada, cuotas, tokens de vista firmados y proxy hacia `osap-omr`. |
| Motor OMR | `osap-omr` en `127.0.0.1:8010` | Conversión, análisis musical, Verovio SVG, FluidSynth, MP4/ZIP y adaptación. |
| Editor | MuseEncore (`/muse/` o `VITE_MUSEENCORE_VIEWER_URL`) | Edición del MusicXML antes de guardar, descargar o aportar. |
| Persistencia del job | `src/osap/infrastructure/omr_jobs_store.py` | Estado, cuota, créditos y resumen del trabajo. |

El proxy usa `OSAP_OMR_URL` (por defecto `http://127.0.0.1:8010`) y un token de vista HMAC de **1 hora** (`view_token`) para permitir descargas y visores sin reenviar el `Authorization` en cada recurso.

---

## 2. Entradas soportadas

1. **PDF del catálogo:** la ficha de obra abre el taller con `?pdf=...&work_id=...&title=...`. El backend valida la URL de origen (SSRF) y descarga el PDF.
2. **PDF subido por el usuario:** arrastrar o seleccionar un PDF (máximo **40 MB**).
3. **MusicXML directo:** `.musicxml`, `.xml` o `.mxl` (máximo **25 MB**). Se carga en el taller **sin pasar por OMR** y **sin consumir cuota OMR**; el job queda `ready` con el resumen del fichero.

Antes de convertir un PDF, el taller llama a `POST /api/v1/omr/estimate` para mostrar páginas y duración estimada, y permite limitar el rango de páginas (`pages`, p. ej. `1-3`).

---

## 3. Taller en dos columnas

- **Columna izquierda:** estado del servicio, cuota disponible, formulario de subida/estimación y tira de **Partituras recientes**.
- **Columna derecha:** pestañas del estudio:
  - **Archivos y revisión:** progreso, incidencias, comparador visual, guardado privado y aportación.
  - **Revisar partitura:** revisor musical en cuatro capas (`/review`).
  - **Adaptar y transponer:** formaciones y transposición.
  - **Ensayo (audio):** pistas FluidSynth, vídeo MP4 y pack ZIP por voces.

Cada partitura reciente se puede volver a cargar en el taller, admite un **comentario/nota por versión** (persistido en `localStorage`, clave `osap_omr_job_notes_v1`) y se puede **quitar de recientes** con el botón `x` (clave `osap_omr_recent_jobs_v1`). El último job activo se recuerda en `osap_omr_active_job_v1`.

---

## 4. Cuotas y permisos

| Perfil | Límite de conversiones |
|---|---|
| Anónimo (por IP) | 1/día |
| Usuario registrado | 3/día |
| Suscriptor | 10/día |
| Administrador | Sin límite |

- Los créditos extra (`omr_credits.bonus_credits`) se consumen cuando se agota la cuota diaria.
- La carga directa de MusicXML, la adaptación/transposición y las pistas de ensayo **no** consumen cuota OMR.
- Guardar en el área privada, aportar al catálogo y publicar exigen sesión. Un anónimo puede convertir y descargar, pero no aportar.
- Cuota agotada: `429 OMR_QUOTA_EXCEEDED` con mensaje que indica registro, crédito por aportación o suscripción.

---

## 5. Endpoints actuales

| Método y ruta | Función |
|---|---|
| `GET /api/v1/omr/status` | Estado de `osap-omr`, cola pendiente y cuota del usuario. |
| `POST /api/v1/omr/estimate` | Páginas y duración estimada de un PDF. |
| `POST /api/v1/omr/jobs` | Encola conversión PDF → MusicXML (`file` o `source_url`, `pages`, `bars_per_system`, `extract_lyrics`, `visual_verify`, `work_id`, `representation_id`, `publish_pdf_allowed`). |
| `POST /api/v1/omr/jobs/import-musicxml` | Carga directa de `.musicxml`/`.xml`/`.mxl`. |
| `GET /api/v1/omr/jobs` | Conversiones recientes del usuario. |
| `GET /api/v1/omr/jobs/{job_id}` | Estado y progreso; refresca contra el motor si sigue en cola/ejecución. |
| `POST /api/v1/omr/jobs/{job_id}/cancel` | Cancela un job en cola o en curso. |
| `GET /api/v1/omr/jobs/{job_id}/musicxml` | MusicXML activo (también `/file/{filename}` y `?download=1`). |
| `PUT /api/v1/omr/jobs/{job_id}/musicxml` | Guarda la versión editada en MuseEncore como MusicXML activo. |
| `POST /api/v1/omr/jobs/{job_id}/deep-study` | Estudio profundo sobre pentagramas con incidencias. |
| `GET /api/v1/omr/jobs/{job_id}/rendered-pdf` | PDF limpio de la partitura convertida o editada. |
| `GET /api/v1/omr/jobs/{job_id}/unrolled-musicxml` | Partitura **entera**: repeticiones, casillas 1ª/2ª y D.C./D.S. desplegadas. |
| `GET /api/v1/omr/jobs/{job_id}/unrolled-pdf` | PDF de la partitura entera. |
| `GET /api/v1/omr/jobs/{job_id}/audio/parts` | Voces/partes disponibles para el ensayo. |
| `GET /api/v1/omr/jobs/{job_id}/audio` | Audio de ensayo (`mode=tutti\|focus\|solo`, `part_index`, `unrolled`, `bpm`, `format`, `engine`). |
| `GET /api/v1/omr/jobs/{job_id}/score-svg` | SVG de Verovio con tiempos por compás para el cursor sincronizado. |
| `GET /api/v1/omr/jobs/{job_id}/review` | Revisor musical inteligente (`classical_counterpoint=true/false`). |
| `GET /api/v1/omr/jobs/{job_id}/video` | Vídeo MP4 HD con partitura, voz resaltada y audio coral. |
| `GET /api/v1/omr/jobs/{job_id}/videos-pack` | ZIP con un MP4 por voz + Tutti. |
| `POST /api/v1/omr/jobs/{job_id}/save-private` | Guarda el trabajo en el área privada sin publicarlo. |
| `GET /api/v1/omr/jobs/{job_id}/measure` | Lee notas/silencios de un compás (`part_index`, `measure_number`). |
| `PATCH /api/v1/omr/jobs/{job_id}/measure` | Corrige notas, duraciones o letra de un compás y devuelve su vista Verovio. |
| `GET /api/v1/omr/jobs/{job_id}/visual-diff` | Comparador visual HTML compás a compás con corrector rápido. |
| `GET /api/v1/omr/arrange/presets` | Formaciones disponibles (SATB, SSA, TTBB, cuerdas, vientos, orquesta, piano). |
| `POST /api/v1/omr/arrange` | Adapta y/o transpone (−12 a +12 semitonos) un MusicXML subido o de un job. |
| `POST /api/v1/omr/jobs/{job_id}/contribute` | Envía el resultado al circuito de aportaciones (idempotente por `omr:{job_id}`). |
| `GET /api/v1/omr/download` | Proxy de descarga con nombre legible `Compositor - Título`. |

Los recursos derivados aceptan `vt` (token de vista) para abrirse en pestañas, visores o el HTML del comparador sin cabecera de autorización.

---

## 6. Revisor musical en cuatro capas (`/review`)

La pestaña **Revisar partitura** llama a `GET /api/v1/omr/jobs/{job_id}/review` y muestra:

1. **Ritmo:** compases con duraciones incompletas o incoherentes.
2. **Tesituras:** rango real por voz/parte y notas fuera de registro.
3. **Armonía:** conducción sobre las voces activas, con opción **Contrapunto clásico** para detectar quintas/octavas paralelas.
4. **Letra:** coherencia de sílabas y silencios.

La respuesta incluye `health_score`, tonalidad, compás, tempo, duración, rango por parte y hallazgos con severidad (`error`, `warning`, `suggestion`). La UI permite filtrar por severidad y saltar a **Corregir en MuseEncore**.

---

## 7. Comparador visual y corrector compás a compás

`GET /api/v1/omr/jobs/{job_id}/visual-diff` devuelve un HTML autocontenido con la comparación óptica y musical compás a compás:

- Ordena los compases sospechosos para revisarlos primero.
- Integra el **corrector rápido**: lee el compás con `GET .../measure` y aplica cambios con `PATCH .../measure`.
- Cada corrección marca el job como editado (`summary.edited`) y actualiza la vista Verovio del compás.
- Los **comentarios/notas por partitura** se guardan en el navegador, de modo que el trabajo de revisión persiste al refrescar o volver al taller.

No se debe interpretar este corrector como publicación: los cambios quedan en el job y solo pasan al catálogo mediante `contribute`.

---

## 8. Ensayo con audio y cursor sincronizado

La pestaña **Ensayo (audio)** permite:

- Listar voces con `GET .../audio/parts`.
- Generar pistas con **FluidSynth a 44,1 kHz** en modo **Tutti**, **voz destacada** o **solo**, con la letra cantada cuando existe.
- Alternar **Entera** (`unrolled=true`) para que las repeticiones se escuchen desplegadas.
- Descargar MP3 o WAV.
- Ver la partitura en **SVG de Verovio** (`score-svg`) con un **cursor deslizante sincronizado** a 60 fps; al pulsar un compás, el audio salta a ese punto.

La sincronización usa los tiempos `start_s`/`end_s` por compás que devuelve `score-svg`.

---

## 9. Vídeo MP4 y pack ZIP por voces

- `GET .../video` genera un **MP4 HD** con la partitura completa, la voz elegida resaltada, el cursor sincronizado y el audio coral.
- `GET .../videos-pack` genera un **ZIP** con un MP4 por cada voz más **Tutti**.
- Ambos aceptan `unrolled` y `bpm`, y se descargan con nombre legible.

La generación puede tardar; el taller muestra tiempo transcurrido y deshabilita acciones mientras se ejecuta.

---

## 10. Adaptación, transposición y partitura entera

- **Adaptar y transponer:** `POST /api/v1/omr/arrange` acepta un MusicXML subido o un `job_id` y devuelve una nueva partitura adaptada a la formación elegida, con transposición de −12 a +12 semitonos. No consume cuota OMR. La adaptación se añade a recientes.
- **Partitura entera:** `unrolled-musicxml` y `unrolled-pdf` despliegan repeticiones, casillas 1ª/2ª y D.C./D.S. para estudio o impresión.

---

## 11. Aportación al catálogo

`POST /api/v1/omr/jobs/{job_id}/contribute` exige sesión y crea **un único expediente** en `contributions` (idempotente por `omr:{job_id}`):

- Adjunta el MusicXML activo o una versión corregida subida en el formulario.
- Puede añadir el PDF original solo si el usuario declara autorización expresa (`pdf_rights_confirmed`).
- Permite aportar a una obra existente (`target_work_id`) o crear una nueva (`title`, `composer_name`).
- Declara derechos y licencia (`rights_declaration`, `license`).
- **Nunca publica directamente**: queda en revisión administrativa.

Guardar en el área privada (`save-private`) es independiente y no envía nada al catálogo.

---

## 12. Seguridad y límites operativos

- Validación de PDF (cabecera `%PDF-`, máximo 40 MB) y MusicXML/MXL (estructura, máximo 25 MB).
- Validación de URL de origen contra hosts permitidos y rangos de IP para evitar SSRF.
- `view_token` HMAC con caducidad de 1 hora; no sustituye la autorización del propietario del job.
- Respuestas de descarga con `X-Content-Type-Options: nosniff` y `Content-Disposition` con nombre legible.
- El servicio `osap-omr` es interno (loopback); la API es la única fachada pública.
- El trabajo pesado (audio, vídeo, estudio profundo) tiene timeouts amplios y puede devolver `503 OMR_SERVICE_UNAVAILABLE` si el motor no responde.

---

## 13. Flujo de usuario (resumen)

1. Entra en `/convertir-pdf` desde una ficha o desde el menú.
2. Sube un PDF (o carga un `.musicxml`/`.xml`/`.mxl`).
3. Ve la estimación, ajusta páginas/opciones y lanza la conversión.
4. Sigue el progreso en el taller; puede cerrar y retomar desde recientes.
5. Revisa con el revisor musical de cuatro capas y el comparador visual.
6. Corrige compases, comenta la versión y, si quiere, edita en MuseEncore.
7. Escucha el ensayo con cursor sincronizado y genera vídeo MP4 o pack ZIP.
8. Guarda en su área privada o aporta al catálogo para revisión administrativa.

---

## 14. Pendientes y notas

- El despliegue a producción requiere `fluidsynth` y `fluid-soundfont-gm` en el servidor (ver `docs/osap/pendientes-2026-12-22.md`).
- El estudio profundo y la corrección automática de octavas en sistemas muy apretados siguen en mejora (caso Brotons).
- Cualquier cambio de contrato debe actualizar este documento, el mapa de rutas (`api-route-map.md`) y las pruebas.

## 15. Referencias

- [Mapa de rutas API](api-route-map.md)
- [Validación MusicXML](musicxml-validation.md)
- [Arquitectura actual](current-architecture.md)
- [Pendientes 2026-12-22](pendientes-2026-12-22.md)
