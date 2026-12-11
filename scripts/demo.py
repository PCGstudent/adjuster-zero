"""Start the local interview studio. Run from any directory: python scripts/demo.py."""

import argparse
import json
import os
import shutil
import socket
import subprocess
import sys
import time
from pathlib import Path
from urllib.error import URLError
from urllib.request import urlopen


ROOT = Path(__file__).resolve().parents[1]
AGENT = ROOT / "agent"
WEB = ROOT / "web"


def available(port):
    with socket.socket() as test:
        try:
            test.bind(("127.0.0.1", port))
        except OSError:
            return False
    return True


def wait_for(url, process, timeout):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        if process.poll() is not None:
            raise RuntimeError(f"Service exited with status {process.returncode} before {url} was ready")
        try:
            with urlopen(url, timeout=1) as response:
                return response.read()
        except (URLError, TimeoutError):
            time.sleep(0.35)
    raise RuntimeError(f"Timed out waiting for {url}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--web-port", type=int, default=3004)
    parser.add_argument("--api-port", type=int, default=8084)
    parser.add_argument("--reuse-agent", action="store_true", help="Build and serve the UI for an existing local demo agent")
    args = parser.parse_args()
    studio = f"http://127.0.0.1:{args.web_port}/flow"
    base = f"http://127.0.0.1:{args.api_port}"
    if not available(args.web_port) or (not args.reuse_agent and not available(args.api_port)):
        sys.exit(f"Port {args.web_port} or {args.api_port} is in use. If the studio is already running, open {studio}.")
    python = AGENT / ".venv" / ("Scripts/python.exe" if os.name == "nt" else "bin/python")
    next_cli = WEB / "node_modules/next/dist/bin/next"
    node = shutil.which("node")
    if not python.is_file() or not next_cli.is_file() or not node:
        sys.exit("Install dependencies first: run 'uv sync --frozen' in agent and 'npm ci' in web. Node.js is required.")

    # Keep demo claims, tool effects and checkpoints in this process even when
    # the user's development .env points at a shared database or tracing service.
    backend_env = dict(os.environ, DATABASE_URL="", SUPABASE_URL="", SUPABASE_ANON_KEY="",
                       SUPABASE_SERVICE_ROLE_KEY="", LANGSMITH_API_KEY="", LANGCHAIN_API_KEY="",
                       LANGSMITH_TRACING="false", LANGCHAIN_TRACING_V2="false",
                       PYTHONPATH=str(AGENT / "src"), ADJUSTER_HOST="127.0.0.1", PORT=str(args.api_port))
    frontend_env = dict(os.environ, ADJUSTER_DEMO_AGENT_URL=base, NEXT_PUBLIC_SUPABASE_URL="",
                        NEXT_PUBLIC_SUPABASE_ANON_KEY="", NEXT_TELEMETRY_DISABLED="1", ADJUSTER_NEXT_DIST=f".next-demo-{args.web_port}")
    services = []
    try:
        if args.reuse_agent:
            with urlopen(f"{base}/healthz", timeout=5) as response:
                health = json.load(response)
            if health.get("db_configured") is not False:
                raise RuntimeError("The studio launcher expects a local in-memory demo agent.")
        else:
            backend = subprocess.Popen([str(python), "-B", "-m", "adjuster_zero"], cwd=AGENT, env=backend_env)
            services.append(backend)
            health = json.loads(wait_for(f"{base}/api/health", backend, 45))
        if not health.get("gemini_configured"):
            print("Starting without Gemini. Recorded evaluations remain available. "
                  "Set GEMINI_API_KEY to run the claims team live.", flush=True)
        print("Building the studio for this agent…", flush=True)
        subprocess.run([node, str(next_cli), "build"], cwd=WEB, env=frontend_env, check=True)
        web = subprocess.Popen([node, str(next_cli), "start", "-H", "127.0.0.1", "-p", str(args.web_port)],
                               cwd=WEB, env=frontend_env)
        services.append(web)
        wait_for(studio, web, 45)
        studio_health = json.loads(wait_for(f"http://127.0.0.1:{args.web_port}/api/health", web, 45))
        if studio_health.get("status") != "ok":
            raise RuntimeError("The claims API is unavailable through the studio.")
        print(f"Studio ready: {studio}\nKeep this process running to retain the session's synthetic cases.", flush=True)
        while all(p.poll() is None for p in services):
            time.sleep(1)
        raise RuntimeError("A demo service exited. See its output above.")
    except KeyboardInterrupt:
        pass
    finally:
        for process in reversed(services):
            if process.poll() is None:
                process.terminate()
                try:
                    process.wait(timeout=8)
                except subprocess.TimeoutExpired:
                    process.kill()
                    process.wait()


if __name__ == "__main__":
    try:
        main()
    except (OSError, RuntimeError, subprocess.CalledProcessError) as error:
        sys.exit(str(error))
