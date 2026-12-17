# Integración Web OSAP ↔ `osap-omr` ↔ MuseEncore

Diseño técnico y de producto para convertir PDFs del catálogo de OSAP a MusicXML (`.mxl`), editarlos en navegador antes de guardar/descargar y publicarlos en el catálogo con control de cuotas, méritos y revisión comunitaria.

---

## 1. Flujo de usuario (extremo a extremo)

### Dos orígenes soportados
- **A. Desde el catálogo OSAP:** en la ficha de una obra con representación PDF accesible, el usuario pulsa **"Convertir a MusicXML (OMR)"**.
- **B. PDF subido por el usuario:** desde una página dedicada (`/convertir-pdf` o desde *Mis aportaciones*), el usuario sube su propio PDF local.

### Pasos comunes
1. **Estimación previa y aviso de tiempo (anti-"colgado"):**
   - Antes de lanzar la conversión, el backend lee el número de páginas del PDF en <200 ms y muestra un aviso claro si la pieza es larga (>3 páginas):
     - *"Esta partitura tiene N páginas. La conversión completa puede tardar ~X minutos. Puedes convertir primero un rango (p. ej. págs. 1–3) o dejarla en segundo plano; te avisaremos al terminar."*
   - Durante la conversión, la UI muestra progreso real (`página X de N · pentagrama Y de M · tiempo transcurrido`) y permite cerrar la pestaña y retomarla después en *Mi cuenta → Mis conversiones* (con notificación interna / email al finalizar).
2. **Comprobación de cuota OMR (`osap-api`):**
   - **Admin (`is_admin`):** **sin limitaciones** (conversiones ilimitadas, sin tope diario ni de guardado/publicación, para pruebas y moderación).
   - **Ver / probar en editor:** se puede mostrar el resultado en el editor **MuseEncore**; para **guardar o descargar** el resultado el usuario **ha de estar logado**.
   - **Usuario logado sin suscripción:** `1` conversión/guardado OMR al día + créditos gratuitos acumulados (`omr_bonus_credits`).
   - **Usuario suscrito (`donor` / plan activo):** `5` conversiones OMR al día.
   - Si no tiene cuota disponible → `429 QUOTA_EXCEEDED` con aviso claro (suscripción o ganar un crédito publicando una conversión revisada).
3. **Cola de conversión asíncrona (`osap-api` → `osap-omr`):**
   - `osap-api` crea un `omr_job` (`queued → running → ready | failed`) y envía el PDF al microservicio interno `osap-omr serve` (`POST /v1/jobs`).
   - El frontend muestra progreso en tiempo real consultando `GET /api/v1/omr/jobs/{job_id}`.
4. **Revisión y edición en `MuseEncore`:**
   - Al terminar, el usuario abre el `.mxl` generado directamente en el **editor `MuseEncore`** acompañado del panel **`visual_diff.html`** (comparación óptica compás a compás con Verovio, ordenado por los compases sospechosos).
   - El usuario corrige los errores en el editor y puede:
     - **Guardar en su cuenta / Descargar `.mxl`** (exige usuario logado y consume 1 unidad de cuota diaria o 1 crédito bonus).
     - **Proponer para publicar en OSAP:**
       - Si venía del catálogo → propone añadir el `.mxl` corregido a la obra existente (`contributions`).
       - Si subió su propio PDF → puede autorizar la publicación **tanto del PDF como del `.mxl`** (declarando explícitamente dominio público o titularidad de derechos, con título/compositor).
5. **Publicación y crédito gratuito:**
   - Cuando la aportación es **aceptada** (revisión de calidad + verificación de derechos), se publica en el catálogo y el usuario recibe **`+1` crédito OMR gratuito** (sin caducidad diaria, consumido cuando agote su cuota base).

---

## 2. Control de calidad, méritos y valoración comunitaria (anti-chapuzas)

El riesgo principal de regalar una conversión por publicar es que usuarios suban conversiones sin revisar. Se mitiga en **tres capas**:

### Capa A — Puerta automática previa (antes de enviar a revisión)
Al pulsar *"Proponer para publicar"*, el backend re-audita el `.mxl` editado con `osap-omr`:
- Exige **`rhythm_accuracy_pct >= 90.0%`** (o justificación explícita si es música sin barra de compás / canto gregoriano).
- Comprueba que el `.mxl` tiene notas reales y difiere del borrador crudo si había incidencias rítmicas graves (`duration_short` / `duration_long`).
- Adjunta automáticamente el nuevo `audit_report.json` y el `visual_diff.html` a la aportación para que el revisor tarde 1–2 minutos en evaluarla.

### Capa B — Niveles de reputación / méritos (`user_omr_reputation`)
Cada usuario acumula puntos de mérito (`karma`) y un nivel automático:

| Nivel | Requisito | Capacidades |
|---|---|---|
| **Nivel 0 — Nuevo** | Usuario registrado | Puede convertir según su cuota y enviar aportaciones a revisión. |
| **Nivel 1 — Revisor** | ≥ 3 aportaciones aceptadas, nota media ≥ 4,0/5, rechazo < 25 % | Puede **valorar y votar** aportaciones de otros usuarios (1–5 estrellas + `Aprobar` / `Pedir corrección` / `Rechazar`). Cada revisión coincidente con el consenso suma `+5` méritos. |
| **Nivel 2 — Editor verificado** | ≥ 10 aportaciones aceptadas, nota media ≥ 4,3/5, rechazo < 10 % | Su voto pesa **×2**. Dos aprobaciones de Nivel ≥ 2 (o 1 de admin) publican automáticamente sin esperar al admin. |
| **Admin** | Rol `admin` | Puede aprobar/rechazar directamente en cualquier momento y auditar disputas. |

### Capa C — Reglas de aceptación y desincentivo al abuso
- **Aceptación comunitaria:** una aportación pasa a `accepted` cuando alcanza **peso de aprobación ≥ 2** (p. ej. 2 revisores de Nivel 1, 1 de Nivel 2 + 1 de Nivel 1, o 1 admin) y **0 rechazos fundamentados**, con valoración media ≥ 4,0/5.
- **No auto-revisión:** un usuario nunca puede votar su propia aportación ni dos cuentas con la misma IP/patrón cruzado en ventana corta.
- **Revisión post-publicación:** cualquier usuario puede reportar errores en un `.mxl` publicado. Si un admin confirma que es una chapuza, la aportación se retira, se revoca el crédito otorgado y se restan puntos de mérito tanto al autor como a los revisores que la aprobaron.

---

## 3. Modelo de datos propuesto (PostgreSQL / SQLite en `osap-api`)

```sql
-- 1. Jobs de conversión OMR
CREATE TABLE omr_jobs (
    id TEXT PRIMARY KEY,
    user_id TEXT,                      -- nullable para prueba anónima (guardar/publicar exige login)
    source_kind TEXT NOT NULL,         -- catalog_pdf | user_upload
    work_id TEXT,
    representation_id TEXT,
    source_pdf_url TEXT,
    uploaded_pdf_path TEXT,            -- si el usuario subió su propio PDF
    publish_pdf_allowed INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL,              -- queued | running | ready | failed
    pages_total INTEGER DEFAULT 0,
    pages_done INTEGER DEFAULT 0,
    staves_total INTEGER DEFAULT 0,
    staves_done INTEGER DEFAULT 0,
    estimated_seconds INTEGER DEFAULT 0,
    result_mxl_path TEXT,
    audit_json TEXT,
    visual_diff_path TEXT,
    error_message TEXT,
    created_at TEXT NOT NULL,
    finished_at TEXT
);

-- 2. Cuotas OMR y créditos por aportaciones aceptadas
CREATE TABLE omr_credits (
    user_id TEXT PRIMARY KEY,
    bonus_credits INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL
);

CREATE TABLE omr_usage (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id TEXT NOT NULL,
    job_id TEXT NOT NULL,
    used_bonus INTEGER NOT NULL DEFAULT 0,
    day_utc TEXT NOT NULL,             -- YYYY-MM-DD
    created_at TEXT NOT NULL
);

-- 3. Reputación y valoraciones cruzadas de aportaciones OMR
CREATE TABLE user_omr_reputation (
    user_id TEXT PRIMARY KEY,
    trust_level INTEGER NOT NULL DEFAULT 0,   -- 0, 1, 2
    karma_points INTEGER NOT NULL DEFAULT 0,
    accepted_count INTEGER NOT NULL DEFAULT 0,
    rejected_count INTEGER NOT NULL DEFAULT 0,
    avg_rating REAL NOT NULL DEFAULT 0.0,
    updated_at TEXT NOT NULL
);

CREATE TABLE contribution_peer_reviews (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    contribution_id INTEGER NOT NULL,
    reviewer_user_id TEXT NOT NULL,
    verdict TEXT NOT NULL,             -- approve | needs_changes | reject
    rating INTEGER NOT NULL,           -- 1..5
    comment TEXT,
    weight INTEGER NOT NULL DEFAULT 1, -- 1 (Nivel 1), 2 (Nivel 2), 99 (Admin)
    created_at TEXT NOT NULL,
    UNIQUE(contribution_id, reviewer_user_id)
);
```

---

## 4. Contrato HTTP interno (`osap-api` → `osap-omr serve`)

El servicio `osap-omr` corre en local (`127.0.0.1:8010`) y en `RemoteIA` (systemd `osap-omr.service`, solo loopback):

- `GET /v1/health` → estado del worker, cola pendiente y versión.
- `POST /v1/jobs` (`multipart/form-data`: `file` PDF + `pages`, `bars_per_system`, `extract_lyrics`, `visual_verify`) → `202 Accepted` con `{job_id, status: "queued"}`.
- `GET /v1/jobs/{job_id}` → `{job_id, status, progress, report, has_musicxml, has_visual_diff, error}`.
- `GET /v1/jobs/{job_id}/musicxml` → descarga del `.musicxml` ensamblado.
- `GET /v1/jobs/{job_id}/visual-diff` → devuelve el `visual_diff.html` autocontenido.

---

## 5. Plan de implementación por bloques

1. **Bloque 1 (este paso):** microservicio HTTP `osap-omr serve` con cola en segundo plano y tests.
2. **Bloque 2 (`osap-api`):** tablas `omr_jobs`, `omr_credits`, `omr_usage` + endpoints `/api/v1/omr/jobs/*` con cuota `1/día` gratis vs `5/día` suscrito.
3. **Bloque 3 (`osap-api/web` + `MuseEncore`):** botón *"Convertir a MusicXML"* en ficha de obra → progreso → abrir resultado en editor `MuseEncore` + pestaña `visual_diff.html` → guardar/descargar o enviar a publicación.
4. **Bloque 4 (`osap-api`):** tablas `user_omr_reputation` + `contribution_peer_reviews`, pantalla de cola de revisión comunitaria y abono automático de `+1` crédito OMR al aceptar.
