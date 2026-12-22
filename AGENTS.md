# AGENTS.md — OSAP (osap-api)

Instrucciones para agentes (Kilo y similares) que trabajen en este repositorio.

## ⚠️ LEER ANTES DE TOCAR EL FRONTEND O LEVANTAR SERVICIOS

El entorno de desarrollo **no usa `vite dev`**. La app se sirve con **Apache (XAMPP)**:
- `http://osap-app` → VirtualHost Apache que sirve el build estático **`web/dist`**
  y proxya `/api` → uvicorn **127.0.0.1:8001**.
- Flujo completo, hosts, comandos y errores a evitar: **`docs/osap/dev-environment.md`**
  (abre este fichero y síguelo).

### Reglas rápidas
1. **Frontend** (`web/src/...`): tras cada cambio, **rebuildar**:
   ```powershell
   cd web
   .\node_modules\.bin\tsc.cmd --noEmit
   node node_modules/vite/bin/vite.js build
   ```
   Apache sirve `web/dist` al instante; recargar `http://osap-app` con cache limpia.
   No usar `npm run dev` (falla por el hook de pnpm/esbuild).
2. **Backend** (`src/osap/...`): tras cada cambio, **reiniciar uvicorn** en 8001:
   ```powershell
   python -m uvicorn --factory src.osap.api.platform_app:create_platform_app --host 127.0.0.1 --port 8001
   ```
3. **Verificar** el proxy: `http://osap-app/api/v1/system/health`.

## Verificaciones estándar (backend)
```powershell
python -m ruff check src/osap tests/osap
python -m mypy src/osap
python -m pytest tests/osap -q
```
Frontend: `tsc --noEmit` y `vitest run` en `web/`.

## Arquitectura de proveedores (v1.3)
- Capa declarativa por YAML en `providers/{omr,imslp,openscore}/` (provider/endpoints/
  mapping/resources.yaml) + `RemoteCatalogProvider` genérico.
- Ver `docs/osap/providers-layer.md` y `docs/osap/README.md`.

## Regla permanente: documentación de scripts
- Todo script que se quede en `script/` (o `scripts/` en osap-storage) y sea lanzable
  debe llevar un **resumen corto al principio** (docstring en Python, comentario en
  PowerShell) y estar **documentado en `docs/osap/scripts.md`** (propósito + uso).
- Aplica a los scripts existentes y a los nuevos.

## Regla permanente: versionado A.B.C (obligatoria)
Detalle en `docs/osap/versioning.md`. Antes de commitear código, clasifica el cambio y
respétalo; si no encaja en la regla, no lo commitees.
- **A** — orientación (MAJOR): rompe contrato/esquema. Exige **punto de control** (tag +
  rama de mantenimiento de la línea anterior) antes de empezar. Afecta a todos los programas.
- **B** — mejora (MINOR): capacidad nueva **compatible**, puede tocar ≥1 programa.
- **C** — corrección (PATCH): solo corrige un defecto, **exactamente un programa**, sin
  cambiar contratos ni esquema, y con prueba. Si toca dos programas → es B; si rompe
  contrato → es A.
- Un número para todo el conjunto: al preparar entrega se alinean los cuatro `pyproject.toml`
  + `osap-api/web/package.json`, se verifica con `script/check-versions.ps1` y se etiqueta
  `vX.Y.Z` en los cuatro repos. Nunca versionar un programa en solitario; nunca reutilizar
  un número; nunca empujar tags/releases sin autorización explícita.
- Toda entrega añade su entrada (clasificación + alcance + evidencia) al historial de
  `docs/osap/versioning.md`.

## Regla permanente: cambios de índice y correspondencia
Ningún reindexado puede cambiar IDs públicos (`index-*`), slugs o URLs sin una **tabla de
correspondencia explícita** `id_anterior → id_nuevo` y un **301** para cada URL antigua.
Antes de desplegar un cambio de índice:

1. Conservar la tabla anterior o generar el mapa completo.
2. Verificar que cada URL del sitemap anterior tiene un destino 200.
3. Añadir una prueba que recorra una muestra de IDs antiguos y compruebe el 301.
4. No borrar la tabla/mapa hasta que Search Console deje de mostrar 404 históricos.

Si no se puede garantizar el mapa, no se cambia el índice. Un 301 hacia un ID que ya no
existe no es una redirección válida.

## Dependencias nuevas en producción
Si un cambio añade una dependencia de Python, hay que instalarla en el venv de producción
(el deploy solo instala lo que explicita `script/deploy.ps1`). Comprobar su presencia con
`ssh RemoteIA ".../.venv/bin/pip show <paquete>"` **antes** de desplegar, para no tumbar el
servicio por un `ImportError` en el arranque.

## Accesos externos y APIs (Google, Cloudflare, IndexNow, IA)
> **Regla de seguridad:** nunca pegar ni commitear tokens, claves ni contraseñas en el repo.
> Documentar aquí únicamente **dónde** residen y qué herramienta/script los usa.

- **Referencia maestra local de credenciales (fuera de Git)**:
  - `D:\Proyectos\AI_OSAP\_backups\CREDENCIALES_MAPA.md` (mapa completo de ubicaciones en local y en `RemoteIA`).
  - `D:\Proyectos\AI_OSAP\_backups\ROTACION_CLAVES_2026-11-09.env` (Google/GitHub OAuth, Cloudflare API `CLOUDFLARE_API_TOKEN_NEW`, R2, PayPal, Gemini 4 claves, OpenAI, YouTube, SMTP).
  - `D:\Proyectos\AI_OSAP\_backups\secrets-20261109.txt` y `pass_osap.txt` (usuarios/claves MariaDB y servicios).
- **Google Search Console (`openmusicrepository.com`, `app.`, `chorus.`)**:
  - Sesión activa en el navegador Chrome local → usar el subagente `browser` sobre
    `https://search.google.com/search-console` para enviar sitemaps, inspeccionar URLs y
    solicitar indexación.
- **Cloudflare API**:
  - Token en `D:\Proyectos\AI_OSAP\_backups\ROTACION_CLAVES_2026-11-09.env` (`CLOUDFLARE_API_TOKEN_NEW`); R2 en `osap-storage/config*.yaml`.
- **IndexNow (Bing / Yandex / buscadores IA)**:
  - `script/indexnow.py` (verificación en `web/public/osap-indexnow-2026.txt`).
- **APIs de IA (Gemini / Groq / OpenAI)** y **YouTube**:
  - En `RemoteIA`: `/etc/openmusicrepository/*.env`, `osap-storage/secrets/gemini.prod.key`, `/opt/osap-videos/.env` (`YOUTUBE_API_KEY`) y `/etc/systemd/system/osap-ai-enrich.service`.



