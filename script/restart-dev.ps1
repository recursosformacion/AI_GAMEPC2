# restart-dev.ps1 — Reinicio limpio del entorno de desarrollo OSAP.
#
# Resumen: mata TODOS los procesos de los servicios OSAP locales (por puerto y por
# command line) y los vuelve a levantar en segundo plano, esperando a que cada uno
# responda en su healthcheck. Pensado para lanzarse desde el escritorio antes de probar.
#
# Servicios (host 127.0.0.1): osap-storage 8000, osap-api 8001, osap-omr 8010, ai-noticias 8401, osap-auth 8200,
# osap-support 8300, osap-blog 8500, chorus 9600, ai-publicidad 8305 y osap-ssr 3000 (Node: HTML SSR de
# compositores, obras y representaciones).
# Apache (osap-app) NO se toca: sirve la SPA y hace de proxy.
#
# Uso:
#   pwsh script/restart-dev.ps1              # se autoeleva (necesario para matar procesos
#                                            # de otra sesión/administrador)
#   pwsh script/restart-dev.ps1 -NoElevate   # sin pedir UAC (puede no poder matar todo)
#   pwsh script/restart-dev.ps1 -SkipKill    # solo arrancar (no mata)
#   pwsh script/restart-dev.ps1 -Build       # además, recompila SSR + SPA (tsc + vite)
#                                            # -> regenera dist-ssr y web/dist

[CmdletBinding()]
param(
    [switch]$NoElevate,
    [switch]$SkipKill,
    [switch]$NoWait,
    [switch]$Build,
    [int]$TimeoutSeconds = 120
)

$ErrorActionPreference = "Stop"
$Root = "D:\Proyectos\AI_OSAP"
$LogDir = Join-Path $env:LOCALAPPDATA "osap-dev\logs"
$StatusLog = Join-Path $LogDir "restart.last.log"
New-Item -ItemType Directory -Force -Path $LogDir | Out-Null
Remove-Item $StatusLog -ErrorAction SilentlyContinue

# Traza con hora de cada fase: si algo se cuelga, se ve dónde se quedó (check-dev.ps1 la
# muestra). Se define ANTES de usarse (si no, PowerShell aborta al primer Write-Status).
function Write-Status([string]$Message) {
    $line = "{0:HH:mm:ss}  {1}" -f (Get-Date), $Message
    Write-Host $line
    if ($script:StatusLog) { Add-Content -Path $script:StatusLog -Value $line -ErrorAction SilentlyContinue }
}

$OidcStateDir = Join-Path $env:LOCALAPPDATA "osap-dev\state"
New-Item -ItemType Directory -Force -Path $OidcStateDir | Out-Null
$OidcStateFile = Join-Path $OidcStateDir "oidc-pending.json"
$TokenDir = Join-Path $env:LOCALAPPDATA "osap-dev"
function Read-DevToken([string]$Name, [string]$Default) {
    $path = Join-Path $TokenDir $Name
    if (Test-Path $path) {
        $value = (Get-Content $path -Raw).Trim()
        if ($value) { return $value }
    }
    return $Default
}
$InternalToken = Read-DevToken "internal-token.txt" "osap-dev-internal-token"
$NewsToken = Read-DevToken "news-token.txt" "osap-dev-news-token"
$ChorusDbUrl = Read-DevToken "chorus-db-url.txt" ""
$services = @(
    [pscustomobject]@{ Name = "osap-storage"; Repo = "osap-storage"; Port = 8000; App = "api.main:app"; Factory = $false; Health = "http://127.0.0.1:8000/api/v1/health"; Env = @{ OSAP_ENV = "development"; OSAP_CONFIG = "config.yaml" } },
    [pscustomobject]@{ Name = "osap-api"; Repo = "osap-api"; Port = 8001; App = "src.osap.api.platform_app:create_platform_app"; Factory = $true; Health = "http://127.0.0.1:8001/api/v1/system/health"; Env = @{ OSAP_ENV = "development"; OSAP_DEPLOYMENT = "development"; OSAP_OIDC_STATE_FILE = $OidcStateFile; OSAP_ADS_BASE_URL = "http://127.0.0.1:8305"; OSAP_ADS_SERVICE_TOKEN = "osap-dev-ads-token"; OSAP_ADS_WEB_BASE = "http://127.0.0.1:8305"; OSAP_ADS_TIMEOUT_SECONDS = "2.5"; OSAP_NEWS_API_BASE = "http://127.0.0.1:8401"; OSAP_NEWS_API_TOKEN = $NewsToken; OSAP_INTERNAL_SERVICE_TOKEN = $InternalToken; OSAP_AUTH_INTERNAL_URL = "http://127.0.0.1:8200"; OSAP_SUPPORT_INTERNAL_URL = "http://127.0.0.1:8300"; OSAP_OMR_URL = "http://127.0.0.1:8010" } },
    [pscustomobject]@{ Name = "osap-omr"; Repo = "osap-omr"; Port = 8010; App = "osap_omr.server:create_app"; Factory = $true; Health = "http://127.0.0.1:8010/v1/health"; Env = @{ PYTHONPATH = "src"; OSAP_OMR_HOST = "127.0.0.1"; OSAP_OMR_PORT = "8010" } },
    [pscustomobject]@{ Name = "ai-noticias"; Repo = "ai_noticias"; Port = 8401; App = "app.api:app"; Factory = $false; Health = "http://127.0.0.1:8401/health"; Env = @{ OSAP_NEWS_API_TOKEN = $NewsToken } },
    [pscustomobject]@{ Name = "osap-auth"; Repo = "osap-auth"; Port = 8200; App = "api.main:create_app_from_settings"; Factory = $true; Health = "http://127.0.0.1:8200/health"; Env = @{ OSAP_AUTH_ENV = "development"; OSAP_INTERNAL_SERVICE_TOKEN = $InternalToken } },
    [pscustomobject]@{ Name = "osap-support"; Repo = "osap-support"; Port = 8300; App = "api.main:create_app_from_settings"; Factory = $true; Health = "http://127.0.0.1:8300/health"; Env = @{ OSAP_SUPPORT_ENV = "development"; OSAP_INTERNAL_SERVICE_TOKEN = $InternalToken } },
    [pscustomobject]@{ Name = "osap-blog"; Repo = "osap-blog"; PythonRepo = "osap-api"; Port = 8500; App = "app:app"; Factory = $false; Health = "http://127.0.0.1:8500/health"; Env = @{ OSAP_BLOG_CONFIG = "config.yaml"; OSAP_BLOG_PUBLIC_URL = "http://osap-blog"; OSAP_BLOG_AUTH_URL = "http://127.0.0.1:8200"; OSAP_PUBLIC_URL = "http://osap-app"; OSAP_API_URL = "http://127.0.0.1:8001/api/v1" } },
    [pscustomobject]@{ Name = "chorus"; Repo = "Chorus"; Port = 9600; App = "app.main:app"; Factory = $false; Health = "http://127.0.0.1:9600/health"; Env = @{ CHORUS_CONFIG = "osap.toml"; CHORUS_DATABASE_URL = $ChorusDbUrl } },
    [pscustomobject]@{ Name = "ai-publicidad"; Repo = "ai_publicidad"; Port = 8305; App = "api.main:app"; Factory = $false; Health = "http://127.0.0.1:8305/health"; Env = @{ AI_PUBLICIDAD_ENV = "development"; AI_PUBLICIDAD_SERVICE_TOKEN = "osap-dev-ads-token"; AI_PUBLICIDAD_PUBLIC_BASE_URL = "http://127.0.0.1:8305"; AI_PUBLICIDAD_PACKAGE_CONTENT_BASE_URL = "http://127.0.0.1:8305"; AI_PUBLICIDAD_PACKAGE_FRAME_ANCESTORS = "http://osap-app http://127.0.0.1:8001 http://localhost:8001"; AI_PUBLICIDAD_ADMIN_HANDOFF_ORIGINS = "http://osap-app,https://app.openmusicrepository.com"; AI_PUBLICIDAD_PACKAGE_ROOT = "data/packages"; AI_PUBLICIDAD_IMAGE_ROOT = "data/media"; AI_PUBLICIDAD_AUTH_URL = "http://127.0.0.1:8200"; AI_PUBLICIDAD_OSAP_PUBLIC_URL = "http://osap-app"; AI_PUBLICIDAD_VISITOR_HASH_SECRET = "osap-dev-visitor-hash" } },
    [pscustomobject]@{ Name = "osap-ssr"; Repo = "osap-api\web"; Port = 3000; Node = $true; Health = "http://127.0.0.1:3000/health"; Env = @{ OSAP_SSR_DEV = "1"; OSAP_API_ORIGIN = "http://127.0.0.1:8001"; OSAP_PUBLIC_ORIGIN = "http://osap-app" } }
)

function Test-Admin {
    $principal = [Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()
    return $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
}

# Matar procesos de otra sesión (o elevados) exige ser admin. Si no lo somos, se relanza
# elevado y el proceso actual termina.
if (-not (Test-Admin) -and -not $NoElevate) {
    Write-Host "Pidiendo permisos de administrador (necesario para matar todos los procesos)..." -ForegroundColor Yellow
    $relaunch = @("-NoProfile", "-ExecutionPolicy", "Bypass", "-NoExit", "-File", "`"$PSCommandPath`"", "-NoElevate")
    if ($SkipKill) { $relaunch += "-SkipKill" }
    if ($NoWait) { $relaunch += "-NoWait" }
    if ($Build) { $relaunch += "-Build" }
    Start-Process -FilePath "pwsh" -Verb RunAs -ArgumentList $relaunch
    exit 0
}

function Resolve-Python([string]$RepoPath) {
    $venv = Join-Path $RepoPath ".venv\Scripts\python.exe"
    if (Test-Path -LiteralPath $venv) {
        & $venv -c "import sys" 2>$null
        if ($LASTEXITCODE -eq 0) { return $venv }
        Write-Host "  venv inválido en $RepoPath (se usa Python del sistema)" -ForegroundColor DarkYellow
    }
    foreach ($candidate in @((Get-Command python -ErrorAction SilentlyContinue).Source, (py -3.12 -c "import sys; print(sys.executable)" 2>$null))) {
        if ($candidate -and (Test-Path -LiteralPath $candidate)) { return $candidate }
    }
    throw "No hay intérprete Python válido para $RepoPath"
}

function Get-PortPids([int]$Port) {
    $pids = @()
    $ErrorActionPreference = "SilentlyContinue"
    $pids += (Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue | Select-Object -ExpandProperty OwningProcess)
    $net = netstat -ano | Select-String -Pattern ":$Port\s+\S+\s+LISTENING"
    foreach ($line in $net) { $pids += [int](($line -split '\s+')[-1]) }
    $ErrorActionPreference = "Stop"
    return @($pids | Where-Object { $_ -gt 0 } | Sort-Object -Unique)
}

function Stop-OsapProcesses {
    $targets = New-Object System.Collections.Generic.HashSet[int]
    foreach ($service in $services) {
        foreach ($procId in (Get-PortPids $service.Port)) { [void]$targets.Add([int]$procId) }
    }
    $stray = Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object {
        $_.CommandLine -and $_.CommandLine -match "(?i)uvicorn" -and $_.CommandLine -match "(?i)osap-(api|storage|support|auth|blog|omr)|ai-publicidad|ai_noticias"
    }
    foreach ($proc in $stray) { [void]$targets.Add([int]$proc.ProcessId) }

    if ($targets.Count -eq 0) { Write-Host "  (no había procesos OSAP)" -ForegroundColor DarkGray; return }
    foreach ($procId in $targets) {
        if ($procId -eq $PID) { continue }
        $output = taskkill /PID $procId /T /F 2>&1
        if ($LASTEXITCODE -eq 0) { Write-Host "  matado PID $procId" -ForegroundColor DarkGray }
        else { Write-Host "  PID $procId no se pudo matar: $output" -ForegroundColor DarkYellow }
    }
}

function Wait-Health([string]$Url, [int]$Timeout) {
    $deadline = (Get-Date).AddSeconds($Timeout)
    while ((Get-Date) -lt $deadline) {
        try {
            $response = Invoke-WebRequest -Uri $Url -TimeoutSec 5 -SkipHttpErrorCheck -UseBasicParsing
            if ($response.StatusCode -ge 200 -and $response.StatusCode -lt 500) { return [int]$response.StatusCode }
        } catch { }
        Start-Sleep -Seconds 2
    }
    return $null
}

function Build-Spa {
    $web = Join-Path (Split-Path $PSScriptRoot -Parent) "web"
    Write-Status "[1/4] Recompilando SSR + SPA (tsc + vite build)..."
    Push-Location $web
    try {
        & ".\node_modules\.bin\tsc.cmd" --noEmit
        if ($LASTEXITCODE -ne 0) { throw "tsc --noEmit falló (corrige los tipos antes de rebuildar)" }
        Remove-Item -LiteralPath "dist-ssr" -Recurse -Force -ErrorAction SilentlyContinue
        & node "node_modules/vite/bin/vite.js" build --config "vite.ssr.config.ts"
        if ($LASTEXITCODE -ne 0) { throw "vite build SSR falló" }
        & node "node_modules/vite/bin/vite.js" build
        if ($LASTEXITCODE -ne 0) { throw "vite build SPA falló" }
        Write-Status "  dist-ssr y web/dist regenerados (reinicia el SSR para cargar el bundle nuevo)"
    } finally {
        Pop-Location
    }
}

Write-Status "=== OSAP dev restart ==="

if ($Build) { Build-Spa } else { Write-Host "[1/4] Build omitido (usa -Build para recompilar web/dist)" -ForegroundColor DarkGray }

$busyNames = @()
if (-not $SkipKill) {
    Write-Status "[2/4] Matando servicios OSAP..."
    Stop-OsapProcesses
    foreach ($service in $services) {
        for ($i = 0; $i -lt 30; $i++) {
            if ((Get-PortPids $service.Port).Count -eq 0) { break }
            Start-Sleep -Milliseconds 500
        }
    }
    $busy = @($services | Where-Object { (Get-PortPids $_.Port).Count -gt 0 })
    if ($busy.Count -gt 0) {
        $busyNames = @($busy | ForEach-Object { $_.Name })
        Write-Host "  Puertos aún ocupados (se omiten): $($busyNames -join ', ')" -ForegroundColor Yellow
        Write-Host "  Ejecuta como administrador para poder matarlos." -ForegroundColor Yellow
    }
} else {
    Write-Host "[2/4] Kill omitido (-SkipKill)" -ForegroundColor DarkGray
}

$logDir = $LogDir

Write-Status "[3/4] Arrancando servicios..."
$started = @()
foreach ($service in $services) {
    if ($busyNames -contains $service.Name) {
        Write-Host "  $($service.Name) omitido (puerto $($service.Port) ocupado)" -ForegroundColor DarkYellow
        continue
    }
    $repoPath = Join-Path $Root $service.Repo
    if ($service.PSObject.Properties.Name -contains "Node" -and $service.Node) {
        foreach ($key in $service.Env.Keys) { Set-Item -Path "Env:$key" -Value $service.Env[$key] }
        try {
            Start-Process -FilePath "node" -ArgumentList "ssr/server.mjs" -WorkingDirectory $repoPath -WindowStyle Hidden `
                -RedirectStandardOutput (Join-Path $logDir "$($service.Name).out.log") `
                -RedirectStandardError (Join-Path $logDir "$($service.Name).err.log")
            $started += $service
            Write-Status "  $($service.Name) -> puerto $($service.Port) (node)"
        } finally {
            foreach ($key in $service.Env.Keys) { Remove-Item -Path "Env:$key" -ErrorAction SilentlyContinue }
        }
        continue
    }
    $pythonRepoPath = if ($service.PSObject.Properties.Name -contains "PythonRepo") { Join-Path $Root $service.PythonRepo } else { $repoPath }
    $python = Resolve-Python $pythonRepoPath
    $arguments = @("-m", "uvicorn")
    if ($service.Factory) { $arguments += @("--factory", $service.App) } else { $arguments += @($service.App) }
    $arguments += @("--host", "127.0.0.1", "--port", "$($service.Port)")

    foreach ($key in $service.Env.Keys) { Set-Item -Path "Env:$key" -Value $service.Env[$key] }
    try {
        Start-Process -FilePath $python -ArgumentList $arguments -WorkingDirectory $repoPath -WindowStyle Hidden `
            -RedirectStandardOutput (Join-Path $logDir "$($service.Name).out.log") `
            -RedirectStandardError (Join-Path $logDir "$($service.Name).err.log")
        $started += $service
        Write-Status "  $($service.Name) -> puerto $($service.Port) ($([IO.Path]::GetFileName($python)))"
    } finally {
        foreach ($key in $service.Env.Keys) { Remove-Item -Path "Env:$key" -ErrorAction SilentlyContinue }
    }
}

Write-Status "[4/4] Esperando healthchecks..."
$failed = @($busyNames)
if ($NoWait) {
    Write-Host "  (-NoWait: se esperan TODOS los healthchecks; sin esto la primera petición de compositores puede dar 503)" -ForegroundColor DarkGray
    foreach ($service in $started) {
        Write-Status "  esperando $($service.Name)..."
        $code = Wait-Health $service.Health $TimeoutSeconds
        if ($code) { Write-Status "  OK  $($service.Name) ($code)" }
        else { Write-Status "  FALLO $($service.Name)  (ver $logDir\$($service.Name).err.log)" }
    }
    $appCode = Wait-Health "http://osap-app/api/v1/system/health" 20
    if ($appCode) { Write-Status "  OK  osap-app (proxy Apache -> osap-api)" }
    else { Write-Status "  AVISO osap-app no responde (¿Apache/XAMPP arrancado?)" }
    $startedNames = @($started | ForEach-Object { $_.Name })
    Write-Host ""
    Write-Host "Arrancados: $($startedNames -join ', ')" -ForegroundColor Cyan
    Write-Host "Web dev:  http://osap-app" -ForegroundColor Cyan
    Write-Host "Logs:     $logDir" -ForegroundColor Cyan
    exit 0
}
foreach ($service in $started) {
    Write-Status "  esperando $($service.Name)..."
    $code = Wait-Health $service.Health $TimeoutSeconds
    if ($code) { Write-Status "  OK  $($service.Name) ($code)" }
    else { Write-Status "  FALLO $($service.Name)  (ver $logDir\$($service.Name).err.log)"; $failed += $service.Name }
}

$appCode = Wait-Health "http://osap-app/api/v1/system/health" 20
if ($appCode) { Write-Host "  OK  osap-app (proxy Apache -> osap-api)" -ForegroundColor Green }
else { Write-Host "  AVISO osap-app no responde (¿Apache/XAMPP arrancado?)" -ForegroundColor Yellow }

Write-Host ""
Write-Host "Web dev:  http://osap-app" -ForegroundColor Cyan
Write-Host "Logs:     $logDir" -ForegroundColor Cyan
if ($failed.Count -gt 0) {
    Write-Host "Servicios con fallo: $($failed -join ', ')" -ForegroundColor Red
    Write-Host "Revisa los logs en $logDir y vuelve a ejecutar el script." -ForegroundColor Yellow
    exit 1
}
Write-Host "Entorno listo." -ForegroundColor Green



