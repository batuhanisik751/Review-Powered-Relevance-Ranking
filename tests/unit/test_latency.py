import json
import threading
import time
from collections import Counter
from dataclasses import replace
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

import pytest

from engine.cli import main
from engine.eval.latency import latency_requests, measure
from engine.eval.queries import Query


def _q(i: int, split: str) -> Query:
    return Query(f"q{i:02d}", f"made-up query {i}", "boston", ("cuisine",), split, None)


DEV = [_q(i, "dev") for i in range(4)]
TEST = [_q(i, "test") for i in range(4, 6)]


class SlowStub:
    """Answers GET /api/v1/search after sleeping, and records what it was sent."""

    def __init__(self, sleep_s: float, hints: tuple[str, ...] = (), refuse_mode: bool = False):
        self.requests: list[dict] = []
        self.calls: list[tuple[str, str]] = []
        stub = self

        class Handler(BaseHTTPRequestHandler):
            def do_GET(self):
                stub.calls.append(("GET", self.path))
                self._answer({k: v[0] for k, v in parse_qs(urlparse(self.path).query).items()})

            def do_POST(self):
                stub.calls.append(("POST", self.path))
                self._answer(json.loads(self.rfile.read(int(self.headers["Content-Length"]))))

            def _answer(self, params):
                stub.requests.append(params)
                time.sleep(sleep_s)
                body = {"results": [], "indexVersion": 3, "hints": list(hints)}
                status = 200
                if refuse_mode and "mode" in params:  # a server without EVAL_MODE=1
                    status = 422
                    body = {
                        "error": {"code": "invalid_params", "message": "mode: unknown parameter"}
                    }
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
def slow():
    s = SlowStub(0.03)
    yield s
    s.close()


def test_requests_cycle_dev_only():
    requests = latency_requests(DEV + TEST, n=10)
    assert len(requests) == 10
    assert {q.split for q in requests} == {"dev"}
    counts = Counter(q.id for q in requests)
    assert set(counts) == {q.id for q in DEV}  # every dev query is used
    assert max(counts.values()) - min(counts.values()) <= 1  # cycled, not sampled
    with pytest.raises(ValueError, match="no dev queries"):
        latency_requests(TEST, n=5)


def test_requests_deterministic():
    many = [_q(i, "dev") for i in range(30)]
    first = [q.id for q in latency_requests(many, n=60, seed=0)]
    assert first == [q.id for q in latency_requests(many, n=60, seed=0)]
    assert first != [q.id for q in latency_requests(many, n=60, seed=1)]
    assert first[:30] != [q.id for q in many]  # shuffled


def test_measure_times_hybrid_requests(slow):
    result = measure(slow.url, latency_requests(DEV, n=6), budget_ms=10)
    assert result.n == 6 and result.over_budget
    assert result.p50 >= 30 and result.p50 <= result.p95 <= result.p99
    warm_up = len(slow.requests) - 6
    assert warm_up == len(DEV)  # one warm-up pass over the distinct queries, not timed
    assert {r["mode"] for r in slow.requests} == {"hybrid"}
    assert not any("weights" in r for r in slow.requests)  # the site's request: default weights


def test_over_budget_exit_code(slow, tmp_path, capsys):
    queries = tmp_path / "queries.yaml"
    queries.write_text(
        "- {id: q01, text: made-up query, city: boston, intents: [cuisine], split: dev}\n"
        "- {id: q02, text: made-up other, city: boston, intents: [cuisine], split: test}\n"
    )
    args = ["eval", "latency", "--base-url", slow.url, "--queries", str(queries)]
    assert main(args + ["--requests", "5", "--budget-ms", "10"]) == 1
    out = capsys.readouterr().out
    assert "p95" in out and "over the 10 ms budget" in out
    assert not any(r["q"] == "made-up other" for r in slow.requests)  # never a test query
    assert main(args + ["--requests", "5", "--budget-ms", "5000"]) == 0
    assert "within the 5000 ms budget" in capsys.readouterr().out


def test_a_server_not_in_eval_mode_is_refused_before_timing(tmp_path, capsys):
    # The deployed site is never in eval mode (E94): say so once, not 422 on the first request.
    queries = tmp_path / "queries.yaml"
    queries.write_text(
        "- {id: q01, text: made-up query, city: boston, intents: [cuisine], split: dev}\n"
    )
    stub = SlowStub(0, refuse_mode=True)
    try:
        code = main(
            [
                "eval",
                "latency",
                "--base-url",
                stub.url,
                "--queries",
                str(queries),
                "--requests",
                "3",
            ]
        )
        assert code == 1  # how the CLI ends on a setup error
        assert "EVAL_MODE=1" in capsys.readouterr().err
        assert len(stub.requests) == 1  # the eval-mode check only
    finally:
        stub.close()


def test_keyword_fallback_refused():
    from engine.eval.systems import EvalRunError

    stub = SlowStub(0, hints=("lexical_only",))
    try:
        with pytest.raises(EvalRunError, match="lexical_only"):
            measure(stub.url, latency_requests(DEV, n=3), budget_ms=500)
    finally:
        stub.close()


def test_location_queries_are_posted_for_timing():
    stub = SlowStub(0)
    try:
        located = [replace(q, user_location=(42.35, -71.07)) for q in DEV[:1]]
        measure(stub.url, latency_requests(located + DEV[1:], n=4), budget_ms=500)
        posted = [
            r for (method, _), r in zip(stub.calls, stub.requests, strict=True) if method == "POST"
        ]
        assert posted and all(r["lat"] == 42.35 and r["lon"] == -71.07 for r in posted)
        assert all("lat" not in path for _, path in stub.calls)
    finally:
        stub.close()


def test_latency_asks_for_the_apis_default_limit(slow):
    # Review finding: no limit was sent, so the API's default (10, then 20) decided what
    # was timed. It's pinned to what the site asks for.
    import re
    from pathlib import Path

    from engine.eval.latency import LIMIT

    limits = Path(__file__).parents[2] / "web" / "lib" / "search" / "limits.ts"
    default = re.search(r"export const DEFAULT_LIMIT = (\d+);", limits.read_text())
    assert default and LIMIT == int(default.group(1))
    measure(slow.url, latency_requests(DEV, n=2), budget_ms=10)
    assert {str(r["limit"]) for r in slow.requests} == {str(LIMIT)}
