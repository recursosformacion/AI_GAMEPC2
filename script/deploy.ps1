# Deploy de OSAP a producción (app.openmusicrepository.com)
#
#   - Construye el frontend (web/dist) localmente.
#   - Empaqueta el backend (src/, providers/, resources/, run.py, pyproject.toml).
#   - Sube los tarballs al servidor y los extrae sobre ~/openmusicrepository.com/osap-api
#     (backend) y ~/openmusicrepository.com/app (SPA).
#   - Despliega la configuración de producción: osap.production.toml (imagen local)
#     se sube y se graba como ~/openmusicrepository.com/osap-api/osap.toml en el servidor.
#   - Reinicia el servicio systemd osap-api.
#
# NOTA de seguridad: osap.production.toml NO debe contener secretos (client_secret vacío).
# Los secretos reales de OIDC y servicio deben ir en el entorno del servicio systemd (OSAP_*),
# que vence a osap.toml. Ver osap.production.toml.
#
# Requiere: ssh/scp/tar y acceso SSH sin contraseña (host `RemoteIA`).
# Uso:   powershell -ExecutionPolicy Bypass -File script/deploy.ps1

param(
    [string]$HostAlias = "RemoteIA",
    [string]$BackendDir = "~/openmusicrepository.com/osap-api",
    [string]$SpaDir = "~/openmusicrepository.com/app",
    [switch]$WithConfig
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$tmp = Join-Path $env:TEMP "osap-deploy"
New-Item -ItemType Directory -Force -Path $tmp | Out-Null
if (-not $env:VITE_VIDEOS_URL) { $env:VITE_VIDEOS_URL = "https://videos.openmusicrepository.com" }
if (-not $env:VITE_BLOG_URL) { $env:VITE_BLOG_URL = "https://blog.openmusicrepository.com" }

function Fail($msg) { Write-Error $msg; exit 1 }

Write-Host "== [1/6] Construyendo frontend (SSR + SPA) ==" -ForegroundColor Cyan
Push-Location (Join-Path $root "web")
& ".\node_modules\.bin\tsc.cmd" --noEmit
if ($LASTEXITCODE -ne 0) { Fail "tsc --noEmit falló" }
Remove-Item -LiteralPath "dist-ssr" -Recurse -Force -ErrorAction SilentlyContinue
& node "node_modules/vite/bin/vite.js" build --config "vite.ssr.config.ts"
if ($LASTEXITCODE -ne 0) { Fail "vite build SSR falló" }
& node "node_modules/vite/bin/vite.js" build
if ($LASTEXITCODE -ne 0) { Fail "vite build falló" }
Pop-Location

Write-Host "== [2/6] Empaquetando backend, SPA y SSR ==" -ForegroundColor Cyan
Push-Location $root
$backendPaths = @("src", "script", "pyproject.toml")
foreach ($opt in @("providers", "resources", "lexicon")) {
    if (Test-Path (Join-Path $root $opt)) { $backendPaths += $opt }
}
tar -czf (Join-Path $tmp "backend.tar.gz") `
    --exclude="__pycache__" --exclude="*.pyc" `
    @backendPaths
if ($LASTEXITCODE -ne 0) { Fail "tar backend falló" }
tar -czf (Join-Path $tmp "dist.tar.gz") --exclude=*maintenance.flag --exclude=*maintenance.token -C (Join-Path $root "web\dist") .
if ($LASTEXITCODE -ne 0) { Fail "tar dist falló" }
tar -czf (Join-Path $tmp "dist-ssr.tar.gz") -C (Join-Path $root "web\dist-ssr") .
if ($LASTEXITCODE -ne 0) { Fail "tar dist-ssr falló" }
Copy-Item (Join-Path $root "web\ssr\server.mjs") (Join-Path $tmp "server.mjs") -Force
Pop-Location

Write-Host "== [3/6] Subiendo al servidor ==" -ForegroundColor Cyan
ssh -o BatchMode=yes $HostAlias "mkdir -p ~/deploy_tmp"
scp -o BatchMode=yes (Join-Path $tmp "backend.tar.gz") (Join-Path $tmp "dist.tar.gz") (Join-Path $tmp "dist-ssr.tar.gz") (Join-Path $tmp "server.mjs") "$($HostAlias):~/deploy_tmp/"
if ($LASTEXITCODE -ne 0) { Fail "scp falló" }
# Config de producción: SOLO con -WithConfig (evita pisar osap.toml del servidor).
if ($WithConfig) {
    $lf = Join-Path $tmp "osap.production.lf.toml"
    ([IO.File]::ReadAllText((Join-Path $root "osap.production.toml"))) -replace "`r`n", "`n" | Set-Content -LiteralPath $lf -NoNewline -Encoding utf8
    scp -o BatchMode=yes $lf "$($HostAlias):~/deploy_tmp/osap.production.toml"
    if ($LASTEXITCODE -ne 0) { Fail "scp config falló" }
} else {
    Write-Host "   (config no se despliega; usa -WithConfig para subir osap.production.toml)"
}
# Vhost nginx versionado (incluye modo mantenimiento, ADR-0037).
scp -o BatchMode=yes (Join-Path $root "deploy\app.openmusicrepository.com.conf") "$($HostAlias):~/deploy_tmp/app.conf"
if ($LASTEXITCODE -ne 0) { Fail "scp vhost falló" }

Write-Host "== [4/6] Extrayendo en el servidor y reiniciando ==" -ForegroundColor Cyan
$configStep = if ($WithConfig) { "cp -f ~/deploy_tmp/osap.production.toml $BackendDir/osap.toml && " } else { "test -f $BackendDir/osap.toml && " }
$remoteCmd = "set -e; $configStep cd $BackendDir && tar -xzf ~/deploy_tmp/backend.tar.gz && " +
    ".venv/bin/pip install --quiet PyMySQL requests Jinja2 PyJWT cryptography python-multipart && " +
    "rm -rf web/dist-ssr && mkdir -p web/dist-ssr && tar -xzf ~/deploy_tmp/dist-ssr.tar.gz -C web/dist-ssr && " +
    "cp ~/deploy_tmp/server.mjs web/ssr/server.mjs && " +
    "cd $SpaDir && rm -rf assets index.html manual && tar -xzf ~/deploy_tmp/dist.tar.gz && " +
    "sudo mkdir -p /etc/nginx/snippets; sudo test -f /etc/nginx/snippets/osap-maintenance-preview.conf || (echo '# preview desactivado' | sudo tee /etc/nginx/snippets/osap-maintenance-preview.conf >/dev/null); " +
    "sudo cp ~/deploy_tmp/app.conf /etc/nginx/sites-enabled/app.openmusicrepository.com.conf && " +
    "sudo nginx -t && sudo nginx -s reload && " +
    "rm -rf ~/deploy_tmp && sudo systemctl restart osap-api.service && sudo systemctl restart osap-ssr.service && echo RESTART_DONE"
$out = ssh -o BatchMode=yes $HostAlias $remoteCmd
$out

Write-Host "== [5/6] Verificando salud ==" -ForegroundColor Cyan
$maxRetries = 10
$delay = 5
$healthy = $false

for ($i = 1; $i -le $maxRetries; $i++) {
    Start-Sleep -Seconds $delay
    try {
        $r = Invoke-RestMethod -Uri "https://app.openmusicrepository.com/api/v1/system/health" -Method Get -TimeoutSec 30
        if ($r.data.status -eq "ok") {
            Write-Host "health: $($r.data.status)"
            $healthy = $true
            break
        }
    } catch {
        Write-Host ("Intento " + $i + " de " + $maxRetries + ": servicio no listo aún...")
    }
}

if (-not $healthy) {
    throw ("El servicio no respondió OK tras " + $maxRetries + " intentos")
}

Write-Host "Deploy completado."
