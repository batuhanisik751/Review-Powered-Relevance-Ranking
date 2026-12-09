import json
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

import pytest

from engine.cli import main
from engine.eval.queries import Query
from engine.eval.systems import (
    EvalRunError,
    EvalSetupError,
    Run,
    check_eval_mode,
    load_run,
    run_api,
    save_run,
)

QUERIES = [
    Query("a1", "tacos", "boston", ("cuisine",), "dev", None),
    Query("a2", "ramen near me", "boston", ("cuisine", "location"), "dev", (42.35, -71.07)),
]


class Stub:
    """A local stand-in for GET /api/v1/search that records what it was sent."""

    def __init__(self, eval_mode: bool = True, fail_on: str | None = None):
        self.requests: list[dict[str, str]] = []
        stub = self

        class Handler(BaseHTTPRequestHandler):
            def do_GET(self):
                params = {k: v[0] for k, v in parse_qs(urlparse(self.path).query).items()}
                stub.requests.append(params)
                if eval_mode and params.get("mode") == "bogus":
                    return self._send(400, {"error": "bad_request", "detail": "mode"})
                if params.get("q") == fail_on:
                    return self._send(503, {"error": "index_not_ready"})
                keys = [f"{params['q']}:{i}" for i in range(3)] + [f"{params['q']}:0"]
                self._send(200, {"results": [{"key": k} for k in keys], "indexVersion": 7})

            def _send(self, status, body):
                data = json.dumps(body).encode()
                self.send_response(status)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)

            def log_message(self, *args):
                pass

        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.url = f"http://127.0.0.1:{self.server.server_port}"
        threading.Thread(target=self.server.serve_forever, daemon=True).start()

    def close(self):
        self.server.shutdown()
        self.server.server_close()


@pytest.fixture
def stub():
    s = Stub()
    yield s
    s.close()


def test_run_round_trips(tmp_path):
    run = Run(
        system="hybrid",
        split="dev",
        created_at="2026-12-08T22:00:00+00:00",
        index_version=3,
        git_sha="abc1234",
        config={"mode": "hybrid", "k": 50},
        results={"a1": ["k1", "k2"], "a2": []},
        latency_ms={"a1": 12.5, "a2": 30.0},
    )
    path = save_run(run, tmp_path)
    assert path.name == "hybrid-2026-12-08-dev.json"
    assert load_run(path) == run


def test_run_api_against_a_stub(stub):
    run = run_api(stub.url, "dense", QUERIES, k=20, index_version=9)
    warm_up, *sent = stub.requests
    assert len(sent) == 2
    assert sent[0] == {
        "q": "tacos",
        "city": "boston",
        "limit": "20",
        "mode": "dense",
        "indexVersion": "9",
    }
    assert sent[1]["lat"] == "42.35" and sent[1]["lon"] == "-71.07"
    assert run.system == "dense" and run.split == "dev" and run.index_version == 7
    # Order kept, repeated keys dropped.
    assert run.results["a1"] == ["tacos:0", "tacos:1", "tacos:2"]
    assert set(run.latency_ms) == {"a1", "a2"}
    assert all(ms >= 0 for ms in run.latency_ms.values())


def test_run_api_stops_on_an_error_answer():
    s = Stub(fail_on="ramen near me")
    try:
        with pytest.raises(EvalRunError, match="a2.*503"):
            run_api(s.url, "hybrid", QUERIES)
    finally:
        s.close()


def test_check_eval_mode_detects_production():
    s = Stub(eval_mode=False)
    try:
        with pytest.raises(EvalSetupError, match="EVAL_MODE"):
            check_eval_mode(s.url)
    finally:
        s.close()


def test_check_eval_mode_accepts_eval_server(stub):
    check_eval_mode(stub.url)
    assert stub.requests[0]["mode"] == "bogus"


def test_test_split_needs_final(capsys):
    assert main(["eval", "run", "--systems", "hybrid", "--split", "test"]) == 2
    assert "--final" in capsys.readouterr().err


def test_unknown_system_refused(capsys):
    assert main(["eval", "run", "--systems", "hybrid,bm25", "--split", "dev"]) == 2
    assert "unknown system 'bm25'" in capsys.readouterr().err
