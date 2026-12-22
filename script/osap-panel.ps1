# osap-panel.ps1 — Lanza el OSAP Control Panel (tipo XAMPP) en ventana de escritorio.
#
# Resumen: comprueba si script/osap-panel.py ya está escuchando en 127.0.0.1:8999; si no,
# se eleva como Administrador (para poder parar/matar cualquier proceso OSAP) y lo arranca
# en segundo plano, abriendo la interfaz en una ventana app (Edge/Chrome --app).
#
# Uso:
#   pwsh script/osap-panel.ps1            # eleva UAC si hace falta arrancar el servidor
#   pwsh script/osap-panel.ps1 -NoAdmin   # arranca sin elevar permisos

[CmdletBinding()]
param(
    [int]$Port = 8999,
    [switch]$NoAdmin
)

$ErrorActionPreference = "Stop"
$url = "http://127.0.0.1:$Port"
$pingUrl = "$url/api/ping"
$pyScript = Join-Path $PSScriptRoot "osap-panel.py"

function Test-PanelUp {
    try {
        $r = Invoke-WebRequest -Uri $pingUrl -TimeoutSec 2 -UseBasicParsing
        return ($r.StatusCode -eq 200)
    } catch {
        return $false
    }
}

function Test-IsAdmin {
    $principal = [Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()
    return $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
}

if (-not (Test-PanelUp)) {
    if (-not $NoAdmin -and -not (Test-IsAdmin)) {
        Start-Process -FilePath "pwsh" -Verb RunAs -ArgumentList @(
            "-NoProfile", "-WindowStyle", "Hidden", "-ExecutionPolicy", "Bypass",
            "-File", "`"$PSCommandPath`"", "-Port", "$Port"
        )
        exit 0
    }

    $py = (Get-Command pythonw -ErrorAction SilentlyContinue).Source
    if (-not $py) { $py = (Get-Command python -ErrorAction SilentlyContinue).Source }
    if (-not $py) { throw "No se encontró 'python' en el PATH." }

    Start-Process -FilePath $py -ArgumentList @("`"$pyScript`"", "--port", "$Port") `
        -WorkingDirectory (Split-Path $PSScriptRoot -Parent) -WindowStyle Hidden

    $deadline = (Get-Date).AddSeconds(8)
    while ((Get-Date) -lt $deadline) {
        if (Test-PanelUp) { break }
        Start-Sleep -Milliseconds 250
    }
}

# Abrir como ventana de escritorio limpia (--app) en Edge o Chrome
$browsers = @(
    "$env:ProgramFiles (x86)\Microsoft\Edge\Application\msedge.exe",
    "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe",
    "$env:ProgramFiles\Google\Chrome\Application\chrome.exe",
    "$env:ProgramFiles (x86)\Google\Chrome\Application\chrome.exe",
    "$env:LOCALAPPDATA\Google\Chrome\Application\chrome.exe"
)
$exe = $browsers | Where-Object { Test-Path $_ } | Select-Object -First 1
if ($exe) {
    Start-Process -FilePath $exe -ArgumentList @("--app=$url", "--window-size=1120,820")
} else {
    Start-Process $url
}
