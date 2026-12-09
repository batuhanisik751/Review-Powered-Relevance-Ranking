import socket
import sys
import urllib.request

import pytest

from engine.eval.server import eval_server
from engine.eval.systems import EvalSetupError


def free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def port_is_free(port: int) -> bool:
    """Nothing accepts connections there any more (the server process is gone)."""
    with socket.socket() as s:
        s.settimeout(1)
        return s.connect_ex(("127.0.0.1", port)) != 0


def static_server(tmp_path, port):
    (tmp_path / "api" / "v1").mkdir(parents=True)
    (tmp_path / "api" / "v1" / "health").write_text("ok")
    return [
        sys.executable,
        "-m",
        "http.server",
        str(port),
        "--bind",
        "127.0.0.1",
        "--directory",
        str(tmp_path),
    ]


def test_server_serves_then_stops(tmp_path):
    port = free_port()
    with eval_server(port, command=static_server(tmp_path, port), build=False) as url:
        assert url == f"http://127.0.0.1:{port}"
        with urllib.request.urlopen(f"{url}/api/v1/health") as response:
            assert response.status == 200
    assert port_is_free(port)


def test_server_stopped_on_error(tmp_path):
    port = free_port()
    with pytest.raises(RuntimeError, match="boom"):
        with eval_server(port, command=static_server(tmp_path, port), build=False):
            raise RuntimeError("boom")
    assert port_is_free(port)


def test_port_in_use_refused(tmp_path):
    with socket.socket() as taken:
        taken.bind(("127.0.0.1", 0))
        taken.listen()
        port = taken.getsockname()[1]
        with pytest.raises(EvalSetupError, match="in use"):
            with eval_server(port, command=static_server(tmp_path, port), build=False):
                pytest.fail("started on a taken port")


def test_server_that_exits_is_reported(tmp_path):
    port = free_port()
    command = [sys.executable, "-c", "import sys; print('no such app'); sys.exit(3)"]
    with pytest.raises(EvalSetupError, match="exited with code 3"):
        with eval_server(port, command=command, build=False, timeout_s=10):
            pytest.fail("never ready")
    assert port_is_free(port)


def test_child_that_ignores_sigterm_is_stopped_too(tmp_path):
    # npm start exits on SIGTERM while the next server it started may still be running.
    import time

    port = free_port()
    child = static_server(tmp_path, port)
    leader = [
        sys.executable,
        "-c",
        "import signal, subprocess, sys\n"
        f"cmd = {child!r}\n"
        "ignore = lambda: signal.signal(signal.SIGTERM, signal.SIG_IGN)\n"
        "subprocess.Popen(cmd, preexec_fn=ignore).wait()\n",
    ]
    with eval_server(port, command=leader, build=False, timeout_s=10):
        assert not port_is_free(port)
    deadline = time.monotonic() + 3
    while not port_is_free(port) and time.monotonic() < deadline:
        time.sleep(0.1)
    assert port_is_free(port)
