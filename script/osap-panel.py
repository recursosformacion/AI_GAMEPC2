"""OSAP Dev Control Panel — Panel web local tipo XAMPP para controlar los servicios OSAP.

Resumen: servidor HTTP ligero (stdlib, puerto 8999) con interfaz web para arrancar,
parar, reiniciar, detectar/matar procesos colgados, compilar frontend (SPA+SSR) y
consultar logs en vivo de los 10 servicios locales de desarrollo OSAP + Apache/MariaDB.

Uso:
    python script/osap-panel.py [--port 8999]
    pwsh script/osap-panel.ps1
"""

from __future__ import annotations

import argparse
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import shutil
import socket
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request

ROOT = Path(r"D:\Proyectos\AI_OSAP")
API_REPO = ROOT / "osap-api"
LOCAL_APP_DATA = Path(os.environ.get("LOCALAPPDATA", str(Path.home() / "AppData" / "Local")))
DEV_DIR = LOCAL_APP_DATA / "osap-dev"
LOG_DIR = DEV_DIR / "logs"
STATE_DIR = DEV_DIR / "state"
BUILD_LOG = LOG_DIR / "frontend-build.log"

CREATE_NO_WINDOW = getattr(subprocess, "CREATE_NO_WINDOW", 0x08000000)
DETACHED_PROCESS = getattr(subprocess, "DETACHED_PROCESS", 0x00000008)

LOG_DIR.mkdir(parents=True, exist_ok=True)
STATE_DIR.mkdir(parents=True, exist_ok=True)


def _read_dev_token(name: str, default: str) -> str:
    path = DEV_DIR / name
    if path.exists():
        val = path.read_text(encoding="utf-8", errors="ignore").strip()
        if val:
            return val
    return default


@dataclass(frozen=True)
class ServiceDef:
    name: str
    label: str
    repo: str
    port: int
    health_url: str
    open_url: str
    app: str = ""
    factory: bool = False
    node: bool = False
    python_repo: str = ""
    env: dict[str, str] = field(default_factory=dict)


def build_service_defs() -> list[ServiceDef]:
    oidc_state = str(STATE_DIR / "oidc-pending.json")
    internal_token = _read_dev_token("internal-token.txt", "osap-dev-internal-token")
    news_token = _read_dev_token("news-token.txt", "osap-dev-news-token")
    chorus_db_url = _read_dev_token("chorus-db-url.txt", "")

    return [
        ServiceDef(
            name="osap-storage",
            label="Storage / Catálogo",
            repo="osap-storage",
            port=8000,
            app="api.main:app",
            factory=False,
            health_url="http://127.0.0.1:8000/api/v1/health",
            open_url="http://127.0.0.1:8000/api/v1/health",
            env={"OSAP_ENV": "development", "OSAP_CONFIG": "config.yaml"},
        ),
        ServiceDef(
            name="osap-api",
            label="API Principal",
            repo="osap-api",
            port=8001,
            app="src.osap.api.platform_app:create_platform_app",
            factory=True,
            health_url="http://127.0.0.1:8001/api/v1/system/health",
            open_url="http://osap-app",
            env={
                "OSAP_ENV": "development",
                "OSAP_DEPLOYMENT": "development",
                "OSAP_OIDC_STATE_FILE": oidc_state,
                "OSAP_ADS_BASE_URL": "http://127.0.0.1:8305",
                "OSAP_ADS_SERVICE_TOKEN": "osap-dev-ads-token",
                "OSAP_ADS_WEB_BASE": "http://127.0.0.1:8305",
                "OSAP_ADS_TIMEOUT_SECONDS": "2.5",
                "OSAP_NEWS_API_BASE": "http://127.0.0.1:8401",
                "OSAP_NEWS_API_TOKEN": news_token,
                "OSAP_INTERNAL_SERVICE_TOKEN": internal_token,
                "OSAP_AUTH_INTERNAL_URL": "http://127.0.0.1:8200",
                "OSAP_SUPPORT_INTERNAL_URL": "http://127.0.0.1:8300",
                "OSAP_OMR_URL": "http://127.0.0.1:8010",
            },
        ),
        ServiceDef(
            name="osap-omr",
            label="Motor OMR / Partituras",
            repo="osap-omr",
            port=8010,
            app="osap_omr.server:create_app",
            factory=True,
            health_url="http://127.0.0.1:8010/v1/health",
            open_url="http://127.0.0.1:8010/v1/health",
            env={"PYTHONPATH": "src", "OSAP_OMR_HOST": "127.0.0.1", "OSAP_OMR_PORT": "8010"},
        ),
        ServiceDef(
            name="osap-auth",
            label="Autenticación / OIDC",
            repo="osap-auth",
            port=8200,
            app="api.main:create_app_from_settings",
            factory=True,
            health_url="http://127.0.0.1:8200/health",
            open_url="http://127.0.0.1:8200/health",
            env={"OSAP_AUTH_ENV": "development", "OSAP_INTERNAL_SERVICE_TOKEN": internal_token},
        ),
        ServiceDef(
            name="osap-support",
            label="Soporte / Tickets",
            repo="osap-support",
            port=8300,
            app="api.main:create_app_from_settings",
            factory=True,
            health_url="http://127.0.0.1:8300/health",
            open_url="http://127.0.0.1:8300/health",
            env={"OSAP_SUPPORT_ENV": "development", "OSAP_INTERNAL_SERVICE_TOKEN": internal_token},
        ),
        ServiceDef(
            name="ai-publicidad",
            label="Publicidad / Banners",
            repo="ai_publicidad",
            port=8305,
            app="api.main:app",
            factory=False,
            health_url="http://127.0.0.1:8305/health",
            open_url="http://127.0.0.1:8305/health",
            env={
                "AI_PUBLICIDAD_ENV": "development",
                "AI_PUBLICIDAD_SERVICE_TOKEN": "osap-dev-ads-token",
                "AI_PUBLICIDAD_PUBLIC_BASE_URL": "http://127.0.0.1:8305",
                "AI_PUBLICIDAD_PACKAGE_CONTENT_BASE_URL": "http://127.0.0.1:8305",
                "AI_PUBLICIDAD_PACKAGE_FRAME_ANCESTORS": "http://osap-app http://127.0.0.1:8001 http://localhost:8001",
                "AI_PUBLICIDAD_ADMIN_HANDOFF_ORIGINS": "http://osap-app,https://app.openmusicrepository.com",
                "AI_PUBLICIDAD_PACKAGE_ROOT": "data/packages",
                "AI_PUBLICIDAD_IMAGE_ROOT": "data/media",
                "AI_PUBLICIDAD_AUTH_URL": "http://127.0.0.1:8200",
                "AI_PUBLICIDAD_OSAP_PUBLIC_URL": "http://osap-app",
                "AI_PUBLICIDAD_VISITOR_HASH_SECRET": "osap-dev-visitor-hash",
            },
        ),
        ServiceDef(
            name="ai-noticias",
            label="Noticias IA",
            repo="ai_noticias",
            port=8401,
            app="app.api:app",
            factory=False,
            health_url="http://127.0.0.1:8401/health",
            open_url="http://127.0.0.1:8401/health",
            env={"OSAP_NEWS_API_TOKEN": news_token},
        ),
        ServiceDef(
            name="osap-blog",
            label="Blog OSAP",
            repo="osap-blog",
            python_repo="osap-api",
            port=8500,
            app="app:app",
            factory=False,
            health_url="http://127.0.0.1:8500/health",
            open_url="http://osap-blog",
            env={
                "OSAP_BLOG_CONFIG": "config.yaml",
                "OSAP_BLOG_PUBLIC_URL": "http://osap-blog",
                "OSAP_BLOG_AUTH_URL": "http://127.0.0.1:8200",
                "OSAP_PUBLIC_URL": "http://osap-app",
                "OSAP_API_URL": "http://127.0.0.1:8001/api/v1",
            },
        ),
        ServiceDef(
            name="chorus",
            label="Chorus (Coros)",
            repo="Chorus",
            port=9600,
            app="app.main:app",
            factory=False,
            health_url="http://127.0.0.1:9600/health",
            open_url="http://127.0.0.1:9600",
            env={"CHORUS_CONFIG": "osap.toml", "CHORUS_DATABASE_URL": chorus_db_url},
        ),
        ServiceDef(
            name="osap-ssr",
            label="SSR SEO (Node)",
            repo=r"osap-api\web",
            port=3000,
            node=True,
            health_url="http://127.0.0.1:3000/health",
            open_url="http://127.0.0.1:3000/health",
            env={
                "OSAP_SSR_DEV": "1",
                "OSAP_API_ORIGIN": "http://127.0.0.1:8001",
                "OSAP_PUBLIC_ORIGIN": "http://osap-app",
            },
        ),
    ]


SERVICES: list[ServiceDef] = build_service_defs()
SERVICES_BY_NAME: dict[str, ServiceDef] = {s.name: s for s in SERVICES}

_BUILD_LOCK = threading.Lock()
_BUILD_STATE: dict[str, object] = {
    "running": False,
    "last_status": "idle",
    "last_finished_at": None,
}


def _resolve_python(repo_path: Path) -> str:
    venv_py = repo_path / ".venv" / "Scripts" / "python.exe"
    if venv_py.exists():
        try:
            r = subprocess.run(
                [str(venv_py), "-c", "import sys"],
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                creationflags=CREATE_NO_WINDOW,
                timeout=5,
            )
            if r.returncode == 0:
                return str(venv_py)
        except Exception:
            pass
    return sys.executable


def _query_ports_windows(ports: list[int]) -> dict[int, list[dict[str, object]]]:
    """Devuelve {puerto: [{pid, state}]} usando Get-NetTCPConnection (detecta Listen y Bound)."""
    result: dict[int, list[dict[str, object]]] = {p: [] for p in ports}
    ports_csv = ",".join(str(p) for p in ports)
    ps_cmd = (
        f"$p=@({ports_csv}); "
        "$c=Get-NetTCPConnection -ErrorAction SilentlyContinue "
        "| Where-Object { ($p -contains $_.LocalPort) -and (\"$($_.State)\" -in @('Listen','Bound')) } "
        "| Select-Object LocalPort,OwningProcess,@{N='State';E={\"$($_.State)\"}}; "
        "if ($c) { $c | ConvertTo-Json -Compress } else { '[]' }"
    )
    shell = shutil.which("pwsh") or "powershell"
    try:
        proc = subprocess.run(
            [shell, "-NoProfile", "-Command", ps_cmd],
            capture_output=True,
            text=True,
            timeout=10,
            creationflags=CREATE_NO_WINDOW,
        )
        raw = (proc.stdout or "").strip()
        if raw:
            data = json.loads(raw)
            if isinstance(data, dict):
                data = [data]
            seen: dict[int, set[int]] = {p: set() for p in ports}
            for row in data:
                port = int(row.get("LocalPort", 0))
                pid = int(row.get("OwningProcess", 0))
                state = str(row.get("State", "Listen"))
                if port in result and pid > 0 and pid not in seen[port]:
                    seen[port].add(pid)
                    result[port].append({"pid": pid, "state": state})
    except Exception:
        pass
    return result


def _check_http(url: str, timeout: float = 2.0) -> tuple[bool, int | None, int, str]:
    t0 = time.perf_counter()
    try:
        req = urllib.request.Request(url, method="GET")
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            ms = int((time.perf_counter() - t0) * 1000)
            code = resp.status
            return (200 <= code < 500), code, ms, ""
    except urllib.error.HTTPError as exc:
        ms = int((time.perf_counter() - t0) * 1000)
        return (200 <= exc.code < 500), exc.code, ms, f"HTTP {exc.code}"
    except Exception as exc:
        ms = int((time.perf_counter() - t0) * 1000)
        return False, None, ms, str(exc)


def _check_tcp(host: str, port: int, timeout: float = 1.0) -> bool:
    try:
        with socket.create_connection((host, port), timeout=timeout):
            return True
    except OSError:
        return False


def _has_recent_err(service_name: str) -> bool:
    err_file = LOG_DIR / f"{service_name}.err.log"
    if not err_file.exists():
        return False
    try:
        size = err_file.stat().st_size
        if size == 0:
            return False
        with err_file.open("rb") as fh:
            fh.seek(max(0, size - 4096))
            tail = fh.read().decode("utf-8", errors="ignore")
        return any(tok in tail for tok in ("Traceback", "ERROR:", "CRITICAL:", "Error:", "Exception"))
    except OSError:
        return False


def get_full_status() -> dict[str, object]:
    ports = [s.port for s in SERVICES]
    port_map = _query_ports_windows(ports)

    def _probe_service(svc: ServiceDef) -> dict[str, object]:
        procs = port_map.get(svc.port, [])
        pids = [p["pid"] for p in procs]
        states = [p["state"] for p in procs]
        has_bound = any(st == "Bound" for st in states)

        if not pids:
            return {
                "name": svc.name,
                "label": svc.label,
                "port": svc.port,
                "pids": [],
                "tcp_states": [],
                "status": "stopped",
                "http_code": None,
                "latency_ms": None,
                "error": "",
                "open_url": svc.open_url,
                "has_err_log": _has_recent_err(svc.name),
            }

        ok, code, ms, err = _check_http(svc.health_url, timeout=2.0)
        if ok and not has_bound:
            status = "running"
        else:
            status = "stuck"
            if has_bound and not err:
                err = "Socket en estado Bound (proceso colgado)"

        return {
            "name": svc.name,
            "label": svc.label,
            "port": svc.port,
            "pids": pids,
            "tcp_states": states,
            "status": status,
            "http_code": code,
            "latency_ms": ms,
            "error": err,
            "open_url": svc.open_url,
            "has_err_log": _has_recent_err(svc.name),
        }

    with ThreadPoolExecutor(max_workers=12) as pool:
        svc_futures = [pool.submit(_probe_service, s) for s in SERVICES]
        apache_fut = pool.submit(_check_http, "http://osap-app/api/v1/system/health", 2.0)
        apache_tcp_fut = pool.submit(_check_tcp, "127.0.0.1", 80, 1.0)
        db_tcp_fut = pool.submit(_check_tcp, "127.0.0.1", 3306, 1.0)

        services_status = [f.result() for f in svc_futures]
        ap_ok, ap_code, ap_ms, ap_err = apache_fut.result()
        ap_tcp = apache_tcp_fut.result()
        db_tcp = db_tcp_fut.result()

    if ap_ok:
        apache_status = "running"
    elif ap_tcp:
        apache_status = "stuck"
        if not ap_err:
            ap_err = "Apache escucha en :80 pero /api no responde (¿osap-api parado?)"
    else:
        apache_status = "stopped"

    return {
        "services": services_status,
        "infra": [
            {
                "name": "apache",
                "label": "Apache (XAMPP / osap-app)",
                "port": 80,
                "status": apache_status,
                "http_code": ap_code,
                "latency_ms": ap_ms,
                "error": ap_err if apache_status != "running" else "",
                "open_url": "http://osap-app",
            },
            {
                "name": "mariadb",
                "label": "MariaDB / MySQL (XAMPP)",
                "port": 3306,
                "status": "running" if db_tcp else "stopped",
                "http_code": None,
                "latency_ms": None,
                "error": "" if db_tcp else "Puerto 3306 cerrado",
                "open_url": "",
            },
        ],
        "build": dict(_BUILD_STATE),
        "log_dir": str(LOG_DIR),
        "is_admin": _is_admin(),
    }


def _is_admin() -> bool:
    try:
        import ctypes

        return bool(ctypes.windll.shell32.IsUserAnAdmin())
    except Exception:
        return False


def _taskkill(pid: int) -> tuple[bool, str]:
    if pid <= 0 or pid == os.getpid():
        return False, "PID protegido"
    proc = subprocess.run(
        ["taskkill", "/PID", str(pid), "/T", "/F"],
        capture_output=True,
        text=True,
        creationflags=CREATE_NO_WINDOW,
        timeout=10,
    )
    msg = (proc.stdout or proc.stderr or "").strip()
    return proc.returncode == 0, msg


def stop_service(svc: ServiceDef) -> dict[str, object]:
    port_map = _query_ports_windows([svc.port])
    pids = [p["pid"] for p in port_map.get(svc.port, [])]
    if not pids:
        return {"ok": True, "message": f"{svc.name} ya estaba parado", "killed": []}
    killed: list[int] = []
    errors: list[str] = []
    for pid in pids:
        ok, msg = _taskkill(int(pid))
        if ok:
            killed.append(int(pid))
        else:
            errors.append(f"PID {pid}: {msg}")
    # Wait briefly for port release
    for _ in range(15):
        if not _query_ports_windows([svc.port]).get(svc.port):
            break
        time.sleep(0.2)
    return {
        "ok": len(errors) == 0,
        "message": f"{svc.name}: parados {killed}" if not errors else "; ".join(errors),
        "killed": killed,
        "errors": errors,
    }


def start_service(svc: ServiceDef) -> dict[str, object]:
    # Reload fresh tokens in case they changed
    fresh = {s.name: s for s in build_service_defs()}[svc.name]
    existing = _query_ports_windows([fresh.port]).get(fresh.port, [])
    if existing:
        return {
            "ok": False,
            "message": f"Puerto {fresh.port} ya ocupado por PID(s) {[p['pid'] for p in existing]}. Para o reinicia primero.",
        }

    repo_path = ROOT / fresh.repo
    if not repo_path.exists():
        return {"ok": False, "message": f"No existe el directorio {repo_path}"}

    out_path = LOG_DIR / f"{fresh.name}.out.log"
    err_path = LOG_DIR / f"{fresh.name}.err.log"

    env = os.environ.copy()
    env.update(fresh.env)

    if fresh.node:
        node_exe = shutil.which("node") or "node"
        cmd = [node_exe, "ssr/server.mjs"]
    else:
        py_repo = ROOT / (fresh.python_repo or fresh.repo)
        py_exe = _resolve_python(py_repo)
        cmd = [py_exe, "-m", "uvicorn"]
        if fresh.factory:
            cmd.extend(["--factory", fresh.app])
        else:
            cmd.append(fresh.app)
        cmd.extend(["--host", "127.0.0.1", "--port", str(fresh.port)])

    with out_path.open("ab") as fout, err_path.open("ab") as ferr:
        banner = f"\n--- [osap-panel] START {time.strftime('%Y-%m-%d %H:%M:%S')} ---\n".encode("utf-8")
        fout.write(banner)
        ferr.write(banner)
        fout.flush()
        ferr.flush()
        proc = subprocess.Popen(
            cmd,
            cwd=str(repo_path),
            env=env,
            stdout=fout,
            stderr=ferr,
            stdin=subprocess.DEVNULL,
            creationflags=CREATE_NO_WINDOW | DETACHED_PROCESS,
        )

    return {"ok": True, "message": f"{fresh.name} arrancado (PID {proc.pid}, puerto {fresh.port})", "pid": proc.pid}


def restart_service(svc: ServiceDef) -> dict[str, object]:
    stop_res = stop_service(svc)
    if not stop_res["ok"]:
        return stop_res
    return start_service(svc)


def kill_stuck_processes() -> dict[str, object]:
    """Mata procesos colgados en puertos OSAP (Bound o sin healthcheck) y procesos uvicorn huérfanos."""
    status = get_full_status()
    targets: dict[int, str] = {}

    for svc in status["services"]:  # type: ignore[index]
        if svc["status"] == "stuck":
            for pid in svc["pids"]:
                targets[int(pid)] = f"{svc['name']} (puerto {svc['port']} colgado)"

    # Also look for stray OSAP uvicorn processes not belonging to a healthy running service
    healthy_pids: set[int] = set()
    for svc in status["services"]:  # type: ignore[index]
        if svc["status"] == "running":
            healthy_pids.update(int(p) for p in svc["pids"])

    ps_stray = (
        "Get-CimInstance Win32_Process -ErrorAction SilentlyContinue "
        "| Where-Object { $_.CommandLine -and $_.CommandLine -match '(?i)uvicorn' "
        "-and $_.CommandLine -match '(?i)osap-(api|storage|support|auth|blog|omr)|osap_omr|ai-publicidad|ai_publicidad|ai_noticias|Chorus' } "
        "| Select-Object ProcessId,CommandLine | ConvertTo-Json -Compress"
    )
    try:
        proc = subprocess.run(
            ["powershell", "-NoProfile", "-Command", ps_stray],
            capture_output=True,
            text=True,
            timeout=8,
            creationflags=CREATE_NO_WINDOW,
        )
        raw = (proc.stdout or "").strip()
        if raw:
            data = json.loads(raw)
            if isinstance(data, dict):
                data = [data]
            for row in data:
                pid = int(row.get("ProcessId", 0))
                if pid > 0 and pid not in healthy_pids and pid not in targets:
                    targets[pid] = "uvicorn OSAP huérfano"
    except Exception:
        pass

    if not targets:
        return {"ok": True, "message": "No se detectaron procesos colgados ni huérfanos.", "killed": [], "errors": []}

    killed: list[str] = []
    errors: list[str] = []
    for pid, reason in targets.items():
        ok, msg = _taskkill(pid)
        if ok:
            killed.append(f"PID {pid} ({reason})")
        else:
            errors.append(f"PID {pid} ({reason}): {msg}")

    return {
        "ok": len(errors) == 0,
        "message": (
            f"Eliminados {len(killed)} proceso(s) colgado(s)."
            if not errors
            else f"Eliminados {len(killed)}, fallaron {len(errors)} (puede requerir abrir como Administrador)."
        ),
        "killed": killed,
        "errors": errors,
    }


def _run_frontend_build() -> None:
    web_dir = API_REPO / "web"
    steps = [
        ("tsc --noEmit", [str(web_dir / "node_modules" / ".bin" / "tsc.cmd"), "--noEmit"]),
        ("vite build SSR", ["node", "node_modules/vite/bin/vite.js", "build", "--config", "vite.ssr.config.ts"]),
        ("vite build SPA", ["node", "node_modules/vite/bin/vite.js", "build"]),
    ]
    with BUILD_LOG.open("wb") as fh:
        fh.write(f"=== Build Frontend {time.strftime('%Y-%m-%d %H:%M:%S')} ===\n".encode("utf-8"))
        ok_all = True
        for title, cmd in steps:
            fh.write(f"\n>>> {title}\n".encode("utf-8"))
            fh.flush()
            try:
                proc = subprocess.run(
                    cmd,
                    cwd=str(web_dir),
                    stdout=fh,
                    stderr=subprocess.STDOUT,
                    creationflags=CREATE_NO_WINDOW,
                    timeout=300,
                )
                if proc.returncode != 0:
                    fh.write(f"\n[ERROR] {title} falló con código {proc.returncode}\n".encode("utf-8"))
                    ok_all = False
                    break
            except Exception as exc:
                fh.write(f"\n[ERROR] {title}: {exc}\n".encode("utf-8"))
                ok_all = False
                break
        if ok_all:
            fh.write("\n=== Build completado OK (web/dist y dist-ssr listos) ===\n".encode("utf-8"))
    with _BUILD_LOCK:
        _BUILD_STATE["running"] = False
        _BUILD_STATE["last_status"] = "ok" if ok_all else "error"
        _BUILD_STATE["last_finished_at"] = time.strftime("%H:%M:%S")


def trigger_frontend_build() -> dict[str, object]:
    with _BUILD_LOCK:
        if _BUILD_STATE["running"]:
            return {"ok": False, "message": "Ya hay una compilación en curso."}
        _BUILD_STATE["running"] = True
        _BUILD_STATE["last_status"] = "running"
    threading.Thread(target=_run_frontend_build, daemon=True).start()
    return {"ok": True, "message": "Compilación iniciada (ver pestaña Build en Logs)."}


def read_log_tail(name: str, stream: str, lines: int = 250) -> dict[str, object]:
    if stream == "build":
        path = BUILD_LOG
    else:
        if name not in SERVICES_BY_NAME:
            return {"ok": False, "content": "", "path": ""}
        ext = "err.log" if stream == "err" else "out.log"
        path = LOG_DIR / f"{name}.{ext}"

    if not path.exists():
        return {"ok": True, "content": f"(Sin archivo de log todavía: {path.name})", "path": str(path), "size": 0}

    try:
        size = path.stat().st_size
        with path.open("rb") as fh:
            # Read last 128 KB max for snappy UI
            fh.seek(max(0, size - 131072))
            raw = fh.read().decode("utf-8", errors="replace")
        all_lines = raw.splitlines()
        tail = "\n".join(all_lines[-lines:])
        return {"ok": True, "content": tail, "path": str(path), "size": size}
    except OSError as exc:
        return {"ok": False, "content": f"Error leyendo log: {exc}", "path": str(path), "size": 0}


def clear_log(name: str, stream: str) -> dict[str, object]:
    if stream == "build":
        path = BUILD_LOG
    else:
        if name not in SERVICES_BY_NAME:
            return {"ok": False, "message": "Servicio desconocido"}
        ext = "err.log" if stream == "err" else "out.log"
        path = LOG_DIR / f"{name}.{ext}"
    try:
        path.write_text("", encoding="utf-8")
        return {"ok": True, "message": f"Log limpiado: {path.name}"}
    except OSError as exc:
        return {"ok": False, "message": f"No se pudo limpiar (¿en uso?): {exc}"}


HTML_PAGE = r"""<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>OSAP Control Panel</title>
<style>
  :root {
    --bg: #0f172a; --panel: #1e293b; --panel-2: #162033; --border: #334155;
    --text: #e2e8f0; --muted: #94a3b8;
    --green: #22c55e; --green-bg: rgba(34,197,94,.14);
    --amber: #f59e0b; --amber-bg: rgba(245,158,11,.15);
    --red: #ef4444; --red-bg: rgba(239,68,68,.15);
    --blue: #38bdf8; --purple: #818cf8;
  }
  * { box-sizing: border-box; }
  body {
    margin: 0; font-family: "Segoe UI", system-ui, -apple-system, sans-serif;
    background: var(--bg); color: var(--text); font-size: 13px;
  }
  header {
    display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 10px;
    padding: 12px 18px; background: linear-gradient(90deg, #1e1b4b, #1e293b);
    border-bottom: 1px solid var(--border);
  }
  .brand { display: flex; align-items: center; gap: 10px; }
  .brand h1 { margin: 0; font-size: 16px; font-weight: 700; letter-spacing: .2px; }
  .pill {
    padding: 3px 9px; border-radius: 999px; font-size: 11px; font-weight: 600;
    background: rgba(129,140,248,.18); color: #c7d2fe; border: 1px solid rgba(129,140,248,.35);
  }
  .pill.admin { background: var(--green-bg); color: #86efac; border-color: rgba(34,197,94,.35); }
  .pill.noadmin { background: var(--amber-bg); color: #fcd34d; border-color: rgba(245,158,11,.35); }

  .toolbar {
    display: flex; flex-wrap: wrap; gap: 8px; padding: 10px 18px;
    background: var(--panel-2); border-bottom: 1px solid var(--border); align-items: center;
  }
  button {
    border: 1px solid var(--border); background: #263449; color: var(--text);
    padding: 6px 11px; border-radius: 6px; cursor: pointer; font-size: 12px; font-weight: 600;
    transition: background .12s, border-color .12s, opacity .12s;
  }
  button:hover:not(:disabled) { background: #33455f; border-color: #475569; }
  button:disabled { opacity: .45; cursor: not-allowed; }
  button.primary { background: #2563eb; border-color: #3b82f6; color: #fff; }
  button.primary:hover:not(:disabled) { background: #1d4ed8; }
  button.success { background: #15803d; border-color: #22c55e; color: #fff; }
  button.success:hover:not(:disabled) { background: #166534; }
  button.danger { background: #b91c1c; border-color: #ef4444; color: #fff; }
  button.danger:hover:not(:disabled) { background: #991b1b; }
  button.warn { background: #b45309; border-color: #f59e0b; color: #fff; }
  button.warn:hover:not(:disabled) { background: #92400e; }
  button.sm { padding: 4px 8px; font-size: 11.5px; }

  .spacer { flex: 1; }
  .toast {
    margin: 10px 18px 0; padding: 8px 12px; border-radius: 6px; font-size: 12.5px;
    display: none; border: 1px solid var(--border); background: var(--panel);
  }
  .toast.show { display: block; }
  .toast.ok { border-color: var(--green); background: var(--green-bg); color: #bbf7d0; }
  .toast.err { border-color: var(--red); background: var(--red-bg); color: #fecaca; }

  main { padding: 12px 18px 18px; display: grid; gap: 14px; }
  .card {
    background: var(--panel); border: 1px solid var(--border); border-radius: 8px; overflow: hidden;
  }
  table { width: 100%; border-collapse: collapse; }
  th, td { padding: 8px 10px; text-align: left; border-bottom: 1px solid rgba(51,65,85,.65); }
  th { font-size: 11px; text-transform: uppercase; letter-spacing: .5px; color: var(--muted); background: var(--panel-2); }
  tr:last-child td { border-bottom: none; }
  tr.selected { background: rgba(56,189,248,.09); }
  tr.infra-row td { background: rgba(15,23,42,.35); }

  .svc-name { font-weight: 700; color: #f8fafc; }
  .svc-label { color: var(--muted); font-size: 11.5px; margin-left: 6px; }
  .mono { font-family: Consolas, "Cascadia Mono", monospace; font-size: 12px; }

  .badge {
    display: inline-flex; align-items: center; gap: 6px; padding: 3px 9px;
    border-radius: 999px; font-size: 11.5px; font-weight: 700;
  }
  .dot { width: 8px; height: 8px; border-radius: 50%; display: inline-block; }
  .b-running { background: var(--green-bg); color: #86efac; }
  .b-running .dot { background: var(--green); box-shadow: 0 0 6px var(--green); }
  .b-stuck { background: var(--amber-bg); color: #fde68a; }
  .b-stuck .dot { background: var(--amber); box-shadow: 0 0 6px var(--amber); }
  .b-stopped { background: rgba(148,163,184,.12); color: var(--muted); }
  .b-stopped .dot { background: #64748b; }

  .err-flag {
    margin-left: 6px; font-size: 10.5px; padding: 1px 6px; border-radius: 4px;
    background: var(--red-bg); color: #fca5a5; border: 1px solid rgba(239,68,68,.35);
    cursor: pointer;
  }
  .actions { display: flex; gap: 5px; flex-wrap: wrap; }
  .err-detail { color: #fca5a5; font-size: 11px; margin-top: 2px; max-width: 280px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

  .log-header {
    display: flex; align-items: center; gap: 8px; flex-wrap: wrap;
    padding: 8px 12px; background: var(--panel-2); border-bottom: 1px solid var(--border);
  }
  .tab {
    padding: 4px 10px; border-radius: 5px; background: transparent; border: 1px solid transparent;
    color: var(--muted); font-size: 12px; cursor: pointer;
  }
  .tab.active { background: #263449; color: #fff; border-color: var(--border); }
  input[type="text"] {
    background: #0f172a; border: 1px solid var(--border); color: var(--text);
    padding: 4px 8px; border-radius: 5px; font-size: 12px; width: 190px;
  }
  label.chk { display: inline-flex; align-items: center; gap: 5px; color: var(--muted); font-size: 12px; cursor: pointer; }
  pre#logBox {
    margin: 0; padding: 10px 12px; height: 270px; overflow: auto;
    background: #0b1120; color: #cbd5e1; font-family: Consolas, "Cascadia Mono", monospace;
    font-size: 11.8px; line-height: 1.45; white-space: pre-wrap; word-break: break-word;
  }
  .log-err-line { color: #f87171; font-weight: 600; }
  .log-warn-line { color: #fbbf24; }
  .log-ok-line { color: #4ade80; }
</style>
</head>
<body>
<header>
  <div class="brand">
    <h1>🎛️ OSAP Control Panel</h1>
    <span id="summaryPill" class="pill">Cargando...</span>
    <span id="adminPill" class="pill">...</span>
  </div>
  <div style="display:flex;gap:8px;align-items:center;">
    <span id="lastUpdate" style="color:var(--muted);font-size:11.5px;"></span>
    <button class="sm" onclick="window.open('http://osap-app','_blank')">🌐 Abrir OSAP</button>
    <button class="sm" onclick="apiPost('/api/open-logs')">📂 Carpeta logs</button>
  </div>
</header>

<div class="toolbar">
  <button class="success" onclick="bulkAction('start-all')">▶ Arrancar todos</button>
  <button class="danger" onclick="bulkAction('stop-all')">■ Parar todos</button>
  <button class="primary" onclick="bulkAction('restart-all')">↻ Reiniciar todos</button>
  <button class="warn" onclick="killStuck()" title="Detecta y mata procesos en estado Bound, sin responder o uvicorn huérfanos">💀 Matar procesos colgados</button>
  <button id="btnBuild" onclick="buildFrontend()">🔨 Compilar Frontend (SPA + SSR)</button>
  <div class="spacer"></div>
  <label class="chk"><input type="checkbox" id="autoRefresh" checked /> Auto-actualizar (3s)</label>
  <button class="sm" onclick="refreshStatus()">⟳ Refrescar</button>
</div>

<div id="toast" class="toast"></div>

<main>
  <div class="card">
    <table>
      <thead>
        <tr>
          <th>Módulo</th>
          <th>Puerto</th>
          <th>PID</th>
          <th>Estado</th>
          <th>Acciones</th>
        </tr>
      </thead>
      <tbody id="svcBody">
        <tr><td colspan="5" style="color:var(--muted);padding:16px;">Consultando servicios...</td></tr>
      </tbody>
    </table>
  </div>

  <div class="card">
    <div class="log-header">
      <strong id="logTitle">Logs: osap-api</strong>
      <button class="tab active" id="tab-err" onclick="setLogStream('err')">err.log</button>
      <button class="tab" id="tab-out" onclick="setLogStream('out')">out.log</button>
      <button class="tab" id="tab-build" onclick="setLogStream('build')">Build Frontend</button>
      <input type="text" id="logFilter" placeholder="Filtrar texto..." oninput="renderLog()" />
      <label class="chk"><input type="checkbox" id="onlyErrors" onchange="renderLog()" /> Solo errores</label>
      <div class="spacer"></div>
      <button class="sm" onclick="refreshLog()">⟳ Leer</button>
      <button class="sm" onclick="clearCurrentLog()">🧹 Limpiar</button>
    </div>
    <pre id="logBox">(Selecciona «Logs» en cualquier servicio)</pre>
  </div>
</main>

<script>
let selectedService = "osap-api";
let logStream = "err";
let rawLogText = "";
let busy = false;

function showToast(msg, ok = true) {
  const el = document.getElementById("toast");
  el.textContent = msg;
  el.className = "toast show " + (ok ? "ok" : "err");
  clearTimeout(el._t);
  el._t = setTimeout(() => { el.className = "toast"; }, 7000);
}

async function apiPost(url) {
  try {
    const r = await fetch(url, { method: "POST" });
    const data = await r.json();
    showToast(data.message || (data.ok ? "Hecho" : "Error"), !!data.ok);
    await refreshStatus();
    await refreshLog();
    return data;
  } catch (e) {
    showToast("Error de comunicación con el panel: " + e, false);
  }
}

async function svcAction(name, action) {
  showToast(`Ejecutando ${action} en ${name}...`, true);
  await apiPost(`/api/service/${encodeURIComponent(name)}/${action}`);
}

async function bulkAction(action) {
  const labels = {"start-all":"Arrancando todos","stop-all":"Parando todos","restart-all":"Reiniciando todos"};
  showToast((labels[action] || action) + "...", true);
  await apiPost(`/api/${action}`);
}

async function killStuck() {
  showToast("Buscando y matando procesos colgados...", true);
  const res = await apiPost("/api/kill-stuck");
  if (res && res.killed && res.killed.length) {
    showToast(`${res.message} [${res.killed.join(", ")}]`, !!res.ok);
  }
}

async function buildFrontend() {
  setLogStream("build");
  await apiPost("/api/build-frontend");
}

function selectLogs(name, stream = "err") {
  selectedService = name;
  logStream = stream;
  updateLogTabs();
  refreshLog();
}

function setLogStream(stream) {
  logStream = stream;
  updateLogTabs();
  refreshLog();
}

function updateLogTabs() {
  document.getElementById("logTitle").textContent =
    logStream === "build" ? "Logs: Build Frontend (SPA + SSR)" : `Logs: ${selectedService}`;
  ["err","out","build"].forEach(t => {
    document.getElementById("tab-" + t).classList.toggle("active", t === logStream);
  });
}

function escapeHtml(s) {
  return s.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;");
}

function renderLog() {
  const filter = (document.getElementById("logFilter").value || "").toLowerCase();
  const onlyErr = document.getElementById("onlyErrors").checked;
  const lines = rawLogText.split("\n");
  const out = [];
  for (const line of lines) {
    const low = line.toLowerCase();
    const isErr = /error|traceback|exception|critical|failed|falló/.test(low);
    const isWarn = !isErr && /warning|aviso|warn/.test(low);
    const isOk = !isErr && /completado ok|startup complete|running on/.test(low);
    if (onlyErr && !isErr) continue;
    if (filter && !low.includes(filter)) continue;
    const safe = escapeHtml(line);
    if (isErr) out.push(`<span class="log-err-line">${safe}</span>`);
    else if (isWarn) out.push(`<span class="log-warn-line">${safe}</span>`);
    else if (isOk) out.push(`<span class="log-ok-line">${safe}</span>`);
    else out.push(safe);
  }
  const box = document.getElementById("logBox");
  const atBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 40;
  box.innerHTML = out.join("\n") || "(Sin líneas que coincidan con el filtro)";
  if (atBottom) box.scrollTop = box.scrollHeight;
}

async function refreshLog() {
  try {
    const r = await fetch(`/api/logs?name=${encodeURIComponent(selectedService)}&stream=${encodeURIComponent(logStream)}`);
    const d = await r.json();
    rawLogText = d.content || "";
    renderLog();
  } catch (_) {}
}

async function clearCurrentLog() {
  await apiPost(`/api/logs/clear?name=${encodeURIComponent(selectedService)}&stream=${encodeURIComponent(logStream)}`);
}

function badgeHtml(st, code, ms) {
  if (st === "running") {
    const extra = code ? ` (${code} · ${ms}ms)` : "";
    return `<span class="badge b-running"><span class="dot"></span>Activo${extra}</span>`;
  }
  if (st === "stuck") {
    return `<span class="badge b-stuck"><span class="dot"></span>Colgado / Error</span>`;
  }
  return `<span class="badge b-stopped"><span class="dot"></span>Parado</span>`;
}

async function refreshStatus() {
  if (busy) return;
  busy = true;
  try {
    const r = await fetch("/api/status");
    const d = await r.json();
    const svcs = d.services || [];
    const running = svcs.filter(s => s.status === "running").length;
    const stuck = svcs.filter(s => s.status === "stuck").length;
    document.getElementById("summaryPill").textContent =
      `${running}/${svcs.length} activos` + (stuck ? ` · ${stuck} colgado(s)` : "");

    const adm = document.getElementById("adminPill");
    adm.textContent = d.is_admin ? "Admin" : "Usuario estándar";
    adm.className = "pill " + (d.is_admin ? "admin" : "noadmin");

    const btnB = document.getElementById("btnBuild");
    if (d.build && d.build.running) {
      btnB.disabled = true;
      btnB.textContent = "⏳ Compilando Frontend...";
    } else {
      btnB.disabled = false;
      const st = d.build && d.build.last_status === "ok" ? " ✓" : (d.build && d.build.last_status === "error" ? " ✗" : "");
      btnB.textContent = "🔨 Compilar Frontend (SPA + SSR)" + st;
    }

    let html = "";
    for (const s of svcs) {
      const sel = s.name === selectedService && logStream !== "build" ? "selected" : "";
      const pids = s.pids.length ? s.pids.join(", ") : "—";
      const errBadge = s.has_err_log
        ? `<span class="err-flag" onclick="selectLogs('${s.name}','err')" title="Hay trazas de error en ${s.name}.err.log">err</span>`
        : "";
      const errLine = s.error ? `<div class="err-detail" title="${escapeHtml(s.error)}">${escapeHtml(s.error)}</div>` : "";
      html += `<tr class="${sel}">
        <td><span class="svc-name">${s.name}</span><span class="svc-label">${s.label}</span>${errBadge}</td>
        <td class="mono">${s.port}</td>
        <td class="mono">${pids}</td>
        <td>${badgeHtml(s.status, s.http_code, s.latency_ms)}${errLine}</td>
        <td>
          <div class="actions">
            ${s.status === "stopped"
              ? `<button class="sm success" onclick="svcAction('${s.name}','start')">▶ Arrancar</button>`
              : `<button class="sm danger" onclick="svcAction('${s.name}','stop')">■ Parar</button>`}
            <button class="sm" onclick="svcAction('${s.name}','restart')">↻ Reiniciar</button>
            <button class="sm" onclick="selectLogs('${s.name}','err')">📄 Logs</button>
            ${s.open_url ? `<button class="sm" onclick="window.open('${s.open_url}','_blank')">↗</button>` : ""}
          </div>
        </td>
      </tr>`;
    }

    for (const inf of (d.infra || [])) {
      const errLine = inf.error ? `<div class="err-detail" title="${escapeHtml(inf.error)}">${escapeHtml(inf.error)}</div>` : "";
      html += `<tr class="infra-row">
        <td><span class="svc-name">${inf.label}</span><span class="svc-label">(XAMPP)</span></td>
        <td class="mono">${inf.port}</td>
        <td class="mono">—</td>
        <td>${badgeHtml(inf.status, inf.http_code, inf.latency_ms)}${errLine}</td>
        <td>
          <div class="actions">
            ${inf.open_url ? `<button class="sm" onclick="window.open('${inf.open_url}','_blank')">↗ Abrir</button>` : `<span style="color:var(--muted);font-size:11.5px;">Gestionado por XAMPP</span>`}
          </div>
        </td>
      </tr>`;
    }

    document.getElementById("svcBody").innerHTML = html;
    document.getElementById("lastUpdate").textContent = "Actualizado " + new Date().toLocaleTimeString();
  } catch (e) {
    showToast("No se pudo actualizar el estado: " + e, false);
  } finally {
    busy = false;
  }
}

refreshStatus();
refreshLog();
setInterval(() => {
  if (document.getElementById("autoRefresh").checked) {
    refreshStatus();
    refreshLog();
  }
}, 3000);
</script>
</body>
</html>
"""


class PanelHandler(BaseHTTPRequestHandler):
    def log_message(self, format: str, *args: object) -> None:
        return  # Keep console clean

    def _send_json(self, payload: dict[str, object], status: int = HTTPStatus.OK) -> None:
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def _send_html(self, html: str) -> None:
        body = html.encode("utf-8")
        self.send_response(HTTPStatus.OK)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self) -> None:
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path
        qs = urllib.parse.parse_qs(parsed.query)

        if path == "/" or path == "/index.html":
            self._send_html(HTML_PAGE)
            return
        if path == "/api/ping":
            self._send_json({"ok": True, "service": "osap-panel"})
            return
        if path == "/api/status":
            self._send_json(get_full_status())
            return
        if path == "/api/logs":
            name = (qs.get("name") or ["osap-api"])[0]
            stream = (qs.get("stream") or ["err"])[0]
            self._send_json(read_log_tail(name, stream))
            return

        self._send_json({"ok": False, "message": "Not found"}, status=HTTPStatus.NOT_FOUND)

    def do_POST(self) -> None:
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path
        qs = urllib.parse.parse_qs(parsed.query)

        if path.startswith("/api/service/"):
            parts = path.strip("/").split("/")
            if len(parts) == 4:
                _, _, name, action = parts
                svc = SERVICES_BY_NAME.get(name)
                if not svc:
                    self._send_json({"ok": False, "message": f"Servicio desconocido: {name}"}, HTTPStatus.NOT_FOUND)
                    return
                if action == "start":
                    self._send_json(start_service(svc))
                    return
                if action == "stop":
                    self._send_json(stop_service(svc))
                    return
                if action == "restart":
                    self._send_json(restart_service(svc))
                    return

        if path == "/api/start-all":
            started, skipped = [], []
            for svc in SERVICES:
                res = start_service(svc)
                if res["ok"]:
                    started.append(svc.name)
                else:
                    skipped.append(svc.name)
            self._send_json({
                "ok": True,
                "message": f"Arrancados: {len(started)} ({', '.join(started) or 'ninguno'}). Ya activos/omitidos: {len(skipped)}.",
            })
            return

        if path == "/api/stop-all":
            errors = []
            for svc in SERVICES:
                res = stop_service(svc)
                if not res["ok"]:
                    errors.append(str(res["message"]))
            self._send_json({
                "ok": len(errors) == 0,
                "message": "Todos los servicios OSAP detenidos." if not errors else "Errores al parar: " + "; ".join(errors),
            })
            return

        if path == "/api/restart-all":
            errors = []
            for svc in SERVICES:
                res = restart_service(svc)
                if not res["ok"]:
                    errors.append(f"{svc.name}: {res['message']}")
            self._send_json({
                "ok": len(errors) == 0,
                "message": "Todos los servicios OSAP reiniciados." if not errors else "Incidencias: " + "; ".join(errors),
            })
            return

        if path == "/api/kill-stuck":
            self._send_json(kill_stuck_processes())
            return

        if path == "/api/build-frontend":
            self._send_json(trigger_frontend_build())
            return

        if path == "/api/open-logs":
            try:
                os.startfile(str(LOG_DIR))  # type: ignore[attr-defined]
                self._send_json({"ok": True, "message": f"Abierta carpeta {LOG_DIR}"})
            except Exception as exc:
                self._send_json({"ok": False, "message": str(exc)})
            return

        if path == "/api/logs/clear":
            name = (qs.get("name") or ["osap-api"])[0]
            stream = (qs.get("stream") or ["err"])[0]
            self._send_json(clear_log(name, stream))
            return

        self._send_json({"ok": False, "message": "Endpoint no válido"}, status=HTTPStatus.NOT_FOUND)


def main() -> None:
    parser = argparse.ArgumentParser(description="OSAP Dev Control Panel")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8999)
    args = parser.parse_args()

    server = ThreadingHTTPServer((args.host, args.port), PanelHandler)
    print(f"OSAP Control Panel escuchando en http://{args.host}:{args.port}", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
