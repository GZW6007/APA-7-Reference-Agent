"""Desktop launcher: install dependencies, log startup, open browser after health check."""
from __future__ import annotations

import argparse
import hashlib
import json
import os
from pathlib import Path
import socket
import subprocess
import sys
import threading
import time
import urllib.request
import webbrowser

ROOT = Path(__file__).resolve().parent
LOG_PATH = ROOT / "startup.log"
APPLICATION = "apa7-reference-agent"


class LauncherError(RuntimeError):
    pass


class Reporter:
    def __init__(self, path: Path = LOG_PATH):
        self.handle = path.open("w", encoding="utf-8", buffering=1)
        self.lock = threading.Lock()

    def write(self, message: str):
        with self.lock:
            line = message.rstrip("\r\n") + "\n"
            self.handle.write(line)
            try:
                sys.stdout.write(line); sys.stdout.flush()
            except UnicodeEncodeError:
                sys.stdout.buffer.write(line.encode(sys.stdout.encoding or "utf-8", errors="replace")); sys.stdout.flush()

    def close(self):
        self.handle.close()


def get_health(port: int) -> dict | None:
    try:
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        with opener.open(f"http://127.0.0.1:{port}/api/health", timeout=0.5) as response:
            value = json.loads(response.read(8192))
        return value if isinstance(value, dict) and value.get("application") == APPLICATION else None
    except (OSError, ValueError):
        return None


def choose_port(preferred: int, version: str, health=get_health) -> tuple[int, bool]:
    """Reuse this exact application version; otherwise select a free local port."""
    current = health(preferred)
    if current and current.get("version") == version:
        return preferred, True
    for port in range(preferred, min(preferred + 11, 65536)):
        try:
            with socket.socket() as sock:
                sock.bind(("127.0.0.1", port))
            return port, False
        except OSError:
            continue
    raise LauncherError("No free port found. Close an older server or use --port 8100.")


def stream_process(command: list[str], reporter: Reporter, env: dict | None = None) -> int:
    reporter.write("Running: " + " ".join(command))
    process = subprocess.Popen(command, cwd=ROOT, env=env, stdout=subprocess.PIPE,
                               stderr=subprocess.STDOUT, text=True, encoding="utf-8", errors="replace")
    try:
        for line in process.stdout:
            reporter.write(line)
        return process.wait()
    except KeyboardInterrupt:
        process.terminate()
        try:
            process.wait(timeout=5)
        except subprocess.TimeoutExpired:
            process.kill(); process.wait()
        raise


def prepare_python(reporter: Reporter, skip_install: bool = False) -> Path:
    if sys.version_info < (3, 10):
        raise LauncherError("Python 3.10+ is required. Install a supported Python and run this launcher again.")
    python = ROOT / ".venv" / ("Scripts/python.exe" if os.name == "nt" else "bin/python")
    if not python.is_file():
        reporter.write("Creating the local Python environment...")
        if stream_process([sys.executable, "-m", "venv", str(ROOT / ".venv")], reporter):
            raise LauncherError("Could not create .venv. Check your Python installation and folder permissions.")
    env = dict(os.environ, PYTHONUTF8="1")
    probe = subprocess.run([str(python), "-c", "import fastapi, uvicorn, multipart, pydantic, pypdf, docx"],
                           cwd=ROOT, env=env, capture_output=True, text=True, encoding="utf-8", errors="replace")
    digest = hashlib.sha256((ROOT / "pyproject.toml").read_bytes()).hexdigest()
    marker = ROOT / ".venv" / ".apa7-dependencies"
    installed = marker.read_text().strip() if marker.exists() else ""
    if skip_install:
        if probe.returncode:
            raise LauncherError("Dependencies are missing; run without --skip-install first.")
    elif probe.returncode or installed != digest:
        reporter.write("Installing/updating project dependencies. Internet access is required for this step.")
        code = stream_process([str(python), "-m", "pip", "install", "--disable-pip-version-check", "-e", ".[all]"], reporter, env)
        if code:
            raise LauncherError("Dependency installation failed. See the pip error above in startup.log.")
        marker.write_text(digest, encoding="utf-8")
    return python


def project_version() -> str:
    import re
    value = (ROOT / "src/apa7_agent/__init__.py").read_text(encoding="utf-8")
    match = re.search(r'__version__\s*=\s*"([^"]+)"', value)
    if not match:
        raise LauncherError("Project version could not be read. Re-download the complete repository.")
    return match.group(1)


def open_page(url: str, reporter: Reporter):
    try:
        if not webbrowser.open_new_tab(url):
            reporter.write(f"Could not open a browser automatically. Open this URL manually: {url}")
    except (webbrowser.Error, OSError):
        reporter.write(f"Could not open a browser automatically. Open this URL manually: {url}")


def serve(python: Path, port: int, reporter: Reporter, open_browser: bool, smoke_test: bool = False):
    version = project_version()
    selected, reused = choose_port(port, version)
    url = f"http://127.0.0.1:{selected}"
    if reused:
        reporter.write(f"The same application version is already running: {url}")
        if open_browser:
            open_page(url, reporter)
        return
    if selected != port:
        reporter.write(f"Port {port} is occupied. Using {selected} instead.")
    env = dict(os.environ, PYTHONUTF8="1", PYTHONUNBUFFERED="1", HOST="127.0.0.1", PORT=str(selected))
    env["PYTHONPATH"] = str(ROOT / "src")
    process = subprocess.Popen([str(python), "-m", "apa7_agent.web.app"], cwd=ROOT, env=env,
                               stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                               text=True, encoding="utf-8", errors="replace")
    def copy_output():
        for line in process.stdout:
            reporter.write(line)
    output_thread = threading.Thread(target=copy_output, daemon=True)
    output_thread.start()
    try:
        deadline = time.monotonic() + 45
        while time.monotonic() < deadline:
            if process.poll() is not None:
                raise LauncherError(f"Web server exited with code {process.returncode}. See startup.log above.")
            status = get_health(selected)
            if status and status.get("version") == version:
                reporter.write(f"READY: {url}")
                reporter.write("Keep this window open. Press Ctrl+C to stop the server.")
                if open_browser:
                    open_page(url, reporter)
                if smoke_test:
                    reporter.write("Startup smoke test passed.")
                    return
                process.wait()
                if process.returncode:
                    raise LauncherError(f"The web server stopped unexpectedly (code {process.returncode}).")
                return
            time.sleep(0.2)
        raise LauncherError("The web server did not become ready in 45 seconds. Read startup.log.")
    finally:
        if process.poll() is None:
            process.terminate()
            try:
                process.wait(timeout=5)
            except subprocess.TimeoutExpired:
                process.kill(); process.wait()
        output_thread.join(timeout=5)


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description="Start the local APA 7 web app and open its browser page.")
    parser.add_argument("--no-browser", action="store_true")
    parser.add_argument("--skip-install", action="store_true", help="Developer option: use existing installed dependencies")
    parser.add_argument("--smoke-test", action="store_true", help="Start, health-check, then stop without opening a browser")
    parser.add_argument("--port", type=int, default=8000)
    args = parser.parse_args(argv)
    reporter = Reporter()
    try:
        reporter.write(f"APA 7 Reference Agent {project_version()}")
        reporter.write(f"Python: {sys.version.split()[0]}; executable: {sys.executable}")
        reporter.write(f"Project folder: {ROOT}")
        if not 1024 <= args.port <= 65525:
            raise LauncherError("Choose a port between 1024 and 65525.")
        python = prepare_python(reporter, args.skip_install)
        serve(python, args.port, reporter, not args.no_browser and not args.smoke_test, args.smoke_test)
        return 0
    except KeyboardInterrupt:
        reporter.write("Server stopped by user.")
        return 0
    except (LauncherError, OSError, ValueError) as exc:
        reporter.write(f"STARTUP FAILED: {exc}")
        reporter.write(f"Please share this log file for troubleshooting: {LOG_PATH}")
        return 1
    finally:
        reporter.close()


if __name__ == "__main__":
    raise SystemExit(main())
