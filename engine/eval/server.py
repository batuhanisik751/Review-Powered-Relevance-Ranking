"""A short-lived production build of the site with EVAL_MODE=1, for eval runs.

It listens on 127.0.0.1 only, refuses a port that is taken, and its whole process
group is stopped when the block ends, on errors and Ctrl-C too.
"""

from __future__ import annotations

import os
import signal
import socket
import subprocess
import tempfile
import time
import urllib.error
import urllib.request
from collections.abc import Iterator
from contextlib import contextmanager, suppress
from pathlib import Path

from engine.config import REPO_ROOT
from engine.eval.systems import EVAL_PORT, EvalSetupError

WEB_DIR = REPO_ROOT / "web"
STOP_WAIT_S = 10


def _port_taken(port: int) -> bool:
    """Something accepts connections on the port (a closed port in TIME_WAIT doesn't count)."""
    with socket.socket() as s:
        s.settimeout(1)
        return s.connect_ex(("127.0.0.1", port)) == 0


def _tail(path: Path, lines: int = 15) -> str:
    try:
        return "\n".join(path.read_text(errors="replace").splitlines()[-lines:])
    except OSError:
        return ""


def _build(cwd: Path, log: Path) -> None:
    print("building the site for the eval (npm run build)...", flush=True)
    with log.open("ab") as out:
        done = subprocess.run(["npm", "run", "build"], cwd=cwd, stdout=out, stderr=out)
    if done.returncode != 0:
        raise EvalSetupError(f"npm run build failed (exit {done.returncode}):\n{_tail(log)}")


def _stop(proc: subprocess.Popen) -> None:
    for sig, wait in ((signal.SIGTERM, STOP_WAIT_S), (signal.SIGKILL, STOP_WAIT_S)):
        try:
            os.killpg(proc.pid, sig)
        except ProcessLookupError:
            return
        try:
            proc.wait(timeout=wait)
            break
        except subprocess.TimeoutExpired:
            continue
    # npm can exit while the server it started is still running: end the whole group.
    with suppress(ProcessLookupError):
        os.killpg(proc.pid, signal.SIGKILL)


@contextmanager
def eval_server(
    port: int = EVAL_PORT,
    *,
    command: list[str] | None = None,
    cwd: Path = WEB_DIR,
    build: bool = True,
    ready_path: str = "/api/v1/health?db=1",
    timeout_s: float = 180,
) -> Iterator[str]:
    if _port_taken(port):
        raise EvalSetupError(f"port {port} is in use; stop whatever is listening there first")
    base_url = f"http://127.0.0.1:{port}"
    with tempfile.TemporaryDirectory(prefix="rprr-eval-") as tmp:
        log = Path(tmp) / "server.log"
        if build:
            _build(cwd, log)
        if command is None:
            command = ["npm", "start", "--", "--port", str(port), "--hostname", "127.0.0.1"]
        env = {**os.environ, "EVAL_MODE": "1", "NEXT_TELEMETRY_DISABLED": "1"}
        with log.open("ab") as out:
            proc = subprocess.Popen(
                command, cwd=cwd, env=env, stdout=out, stderr=out, start_new_session=True
            )
        try:
            deadline = time.monotonic() + timeout_s
            while True:
                code = proc.poll()
                if code is not None:
                    raise EvalSetupError(
                        f"the eval server exited with code {code} before it was ready:\n"
                        f"{_tail(log)}"
                    )
                try:
                    with urllib.request.urlopen(base_url + ready_path, timeout=5) as response:
                        if response.status == 200:
                            break
                except (urllib.error.URLError, ConnectionError, TimeoutError):
                    pass
                if time.monotonic() > deadline:
                    raise EvalSetupError(
                        f"the eval server wasn't ready after {timeout_s:.0f} s:\n{_tail(log)}"
                    )
                time.sleep(0.25)
            yield base_url
        finally:
            _stop(proc)
