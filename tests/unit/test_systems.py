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


NOT_READY = (503, {"error": {"code": "index_not_ready", "message": "the index is being built"}})


class Stub:
    """A local stand-in for /api/v1/search (GET, or POST with a JSON body) that records
    what it was sent: requests holds the query parameters or the body, calls the method
    and path of each."""

    def __init__(
        self,
        eval_mode: bool = True,
        fail_on: str | None = None,
        fail_answer: tuple[int, dict] = NOT_READY,
        version: int | None = None,
        hints: tuple[str, ...] = (),
        model: str = "minilm",
    ):
        self.requests: list[dict] = []
        self.calls: list[tuple[str, str]] = []
        stub = self

        class Handler(BaseHTTPRequestHandler):
            def do_GET(self):
                stub.calls.append(("GET", self.path))
                params = {k: v[0] for k, v in parse_qs(urlparse(self.path).query).items()}
                unknown = sorted(set(params) & {"mode", "weights", "indexVersion"})
                if not eval_mode and unknown:  # production refuses eval fields in a URL
                    stub.requests.append(params)
                    message = f'Unknown parameter "{unknown[0]}": GET /search takes q, city, ...'
                    error = {"code": "validation_failed", "message": message}
                    return self._send(422, {"error": error})
                self._answer(params)

            def do_POST(self):
                stub.calls.append(("POST", self.path))
                length = int(self.headers.get("Content-Length", 0))
                assert self.headers.get("Content-Type") == "application/json"
                self._answer(json.loads(self.rfile.read(length)))

            def _answer(self, params):
                stub.requests.append(params)
                if eval_mode and params.get("mode") == "bogus":
                    error = {"code": "validation_failed", "message": "mode must be one of x"}
                    return self._send(422, {"error": error})
                if params.get("q") == fail_on:
                    return self._send(*fail_answer)
                keys = [f"{params['q']}:{i}" for i in range(3)] + [f"{params['q']}:0"]
                answered = version or int(params.get("indexVersion", 7))
                self._send(
                    200,
                    {
                        "results": [{"key": k} for k in keys],
                        "indexVersion": answered,
                        "embedModel": model,
                        "hints": list(hints),
                    },
                )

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
    assert path.name == "hybrid-2026-12-08-220000-dev.json"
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
    # The query with a location is posted: its location is never in a URL (decision 6.3).
    assert sent[1] == {
        "q": "ramen near me",
        "city": "boston",
        "limit": 20,
        "mode": "dense",
        "indexVersion": 9,
        "lat": 42.35,
        "lon": -71.07,
    }
    assert [method for method, _ in stub.calls] == ["GET", "GET", "POST"]
    assert stub.calls[2][1] == "/api/v1/search"
    assert run.system == "dense" and run.split == "dev" and run.index_version == 9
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


def test_run_api_refuses_another_version():
    # A server that ignores indexVersion (an old build) answers with the live version.
    s = Stub(version=7)
    try:
        with pytest.raises(EvalRunError, match="asked for index version 9"):
            run_api(s.url, "hybrid", QUERIES, index_version=9)
    finally:
        s.close()


def test_hybrid_that_fell_back_to_lexical_is_refused():
    s = Stub(hints=("lexical_only",))
    try:
        with pytest.raises(EvalRunError, match="lexical_only"):
            run_api(s.url, "hybrid", QUERIES)
        assert run_api(s.url, "lexical", QUERIES).results["a1"]
    finally:
        s.close()


def test_location_queries_are_posted():
    s = Stub(hints=("lexical_only",))
    try:
        located = [QUERIES[1]]
        with pytest.raises(EvalRunError, match="lexical_only"):
            run_api(s.url, "hybrid", located, weights={"rel": 2})
        assert all(method == "POST" and "?" not in path for method, path in s.calls)
        assert all("42.35" not in path for _, path in s.calls)
        assert s.requests[0]["weights"] == {"rel": 2}  # an object in a body, not JSON text
    finally:
        s.close()


def test_error_message_is_read_from_the_new_shape():
    error = {"code": "validation_failed", "message": "limit too big"}
    s = Stub(fail_on="tacos", fail_answer=(422, {"error": error}))
    try:
        with pytest.raises(EvalRunError, match="a1 got HTTP 422 limit too big"):
            run_api(s.url, "hybrid", QUERIES[1:] + QUERIES[:1])
    finally:
        s.close()


def test_runs_must_match_the_version_labels_are_mapped_with():
    from engine.eval.systems import check_versions

    runs = [
        Run("hybrid", "dev", "t", 3, "x", {}, {}),
        Run("legacy_tfidf", "dev", "t", 4, "x", {}, {}),
    ]
    with pytest.raises(EvalRunError, match="live version is 3"):
        check_versions(runs, 3)
    check_versions(runs[:1], 3)


def test_check_eval_mode_detects_production():
    s = Stub(eval_mode=False)
    try:
        with pytest.raises(EvalSetupError, match="EVAL_MODE"):
            check_eval_mode(s.url)
    finally:
        s.close()


def test_check_eval_mode_accepts_eval_server(stub):
    check_eval_mode(stub.url)
    assert stub.requests[0]["mode"] == "lexical"  # a real eval field a production server refuses


def test_test_split_needs_final(capsys):
    assert main(["eval", "run", "--systems", "hybrid", "--split", "test"]) == 2
    assert "--final" in capsys.readouterr().err


def test_unknown_system_refused(capsys):
    assert main(["eval", "run", "--systems", "hybrid,bm25", "--split", "dev"]) == 2
    assert "unknown system 'bm25'" in capsys.readouterr().err


def test_smoke_runs_stay_out_of_the_eval_folders():
    from engine.cli import _parser as build_parser
    from engine.eval.cli import REPORTS_DIR, RUNS_DIR, output_dirs

    parser = build_parser()
    real = parser.parse_args(["eval", "run", "--systems", "hybrid", "--split", "dev"])
    assert output_dirs(real) == (RUNS_DIR, REPORTS_DIR)
    smoke = parser.parse_args(
        ["eval", "run", "--systems", "hybrid", "--split", "dev", "--queries", "x.yaml"]
    )
    runs, reports = output_dirs(smoke)
    assert RUNS_DIR not in runs.parents and runs != RUNS_DIR
    assert reports == runs


def _final(tmp_path, *extra):
    reports, runs = tmp_path / "reports", tmp_path / "runs"
    reports.mkdir(exist_ok=True)
    runs.mkdir(exist_ok=True)
    return main(
        ["eval", "run", "--systems", "hybrid", "--split", "test", "--final"]
        + ["--reports-dir", str(reports), "--runs-dir", str(runs), *extra]
    )


def test_second_final_run_refused(tmp_path, capsys):
    (tmp_path / "reports").mkdir()
    (tmp_path / "reports" / "2026-12-20-120000-test.md").write_text("# report\n")
    assert _final(tmp_path) == 2
    err = capsys.readouterr().err
    assert "--again" in err and "2026-12-20-120000-test.md" in err
    # Runs saved by a test run whose report was skipped count too.
    (tmp_path / "reports" / "2026-12-20-120000-test.md").unlink()
    (tmp_path / "runs" / "hybrid-2026-12-20-120000-test.json").write_text("{}\n")
    assert _final(tmp_path) == 2
    assert "--again" in capsys.readouterr().err


def test_again_needs_final_and_a_reason(capsys):
    assert main(["eval", "run", "--systems", "hybrid", "--split", "dev", "--again", "x"]) == 2
    assert "--again" in capsys.readouterr().err
    args = ["eval", "run", "--systems", "hybrid", "--split", "test", "--final", "--again", " "]
    assert main(args) == 2
    assert "reason" in capsys.readouterr().err


def test_final_run_number_counts_runs_without_a_report(tmp_path):
    from engine.eval.cli import final_run_number

    runs, reports = tmp_path / "runs", tmp_path / "reports"
    runs.mkdir()
    reports.mkdir()
    assert final_run_number(runs, reports) == 1
    # Run 1 saved its runs but wrote no report (no test labels yet).
    for system in ("hybrid", "legacy_tfidf"):
        (runs / f"{system}-2026-12-20-120000-test.json").write_text("{}\n")
    (runs / "hybrid-2026-12-19-090000-dev.json").write_text("{}\n")
    assert final_run_number(runs, reports) == 2
    (reports / "2026-12-20-120000-test.md").write_text("# report\n")
    assert final_run_number(runs, reports) == 2
    (reports / "2026-12-21-080000-test.md").write_text("# report\n")
    assert final_run_number(runs, reports) == 3


def test_eval_run_writes_metrics_json(tmp_path):
    from engine.cli import _parser as build_parser
    from engine.eval.cli import METRICS_PATH, metrics_path_for, write_metrics

    assert METRICS_PATH.relative_to(METRICS_PATH.parents[2]).as_posix() == "web/data/metrics.json"
    from engine.eval.systems import SYSTEMS

    parser = build_parser()
    every = ",".join(SYSTEMS)
    real = parser.parse_args(["eval", "run", "--systems", every, "--split", "dev"])
    assert metrics_path_for(real) == METRICS_PATH
    smoke = parser.parse_args(
        ["eval", "run", "--systems", every, "--split", "dev", "--queries", "x.yaml"]
    )
    assert metrics_path_for(smoke) is None  # a smoke run leaves the site's file alone
    # Review finding: a run of some systems replaced the split with only those, without
    # the baseline the summary names. Only a run of every system updates the site.
    some = parser.parse_args(["eval", "run", "--systems", "hybrid", "--split", "dev"])
    assert metrics_path_for(some) is None

    path = tmp_path / "metrics.json"
    path.write_text('{"status": "pending"}\n')
    write_metrics(path, {"split": "dev", "n": 1})
    write_metrics(path, {"split": "test", "n": 2})
    write_metrics(path, {"split": "dev", "n": 3})
    assert json.loads(path.read_text()) == {
        "status": "ready",
        "splits": {"dev": {"split": "dev", "n": 3}, "test": {"split": "test", "n": 2}},
    }
