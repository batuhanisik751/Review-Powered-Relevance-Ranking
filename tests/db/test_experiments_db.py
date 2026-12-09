import json
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

import pytest

from engine.eval.experiments import Experiment, Variant, run_experiment, version_for
from engine.eval.queries import Query
from engine.eval.systems import EvalSetupError
from tests.db.test_gate_db import BAD, GOOD, copy_as_building

QUERIES = [
    Query("f01", "pizza", "boston", ("cuisine",), "dev", None),
    Query("f09", "cafe", "boston", ("cuisine",), "test", None),
]
LABELS = {
    "f01": {"overture:seed-pizza": 3, "overture:seed-cafe": 1},
    "f09": {"overture:seed-cafe": 3},
}


def as_experiment(conn, model: str) -> tuple[int, int]:
    """A copy of the live version's places as an experiment version built with model."""
    live, new = copy_as_building(conn)
    conn.execute(
        "update index_version set status = 'experiment', embed_model = %s, "
        "sources = (select sources from index_version where id = %s) where id = %s",
        (model, live, new),
    )
    return live, new


def test_version_for_model(seeded):
    live = seeded.execute(
        "select id, embed_model from index_version where status = 'live'"
    ).fetchone()
    assert version_for(seeded, live[1]) == live[0]
    with pytest.raises(EvalSetupError, match="--model arctic-s --experiment"):
        version_for(seeded, "arctic-s")
    _, first = as_experiment(seeded, "arctic-s")
    _, newest = as_experiment(seeded, "arctic-s")
    assert version_for(seeded, "arctic-s") == newest != first
    # Built from other snapshots than the live version: not a fair comparison.
    seeded.execute(
        """update index_version set sources = sources || '{"snapshots": {"osm": "other"}}' """
        "where id = %s",
        (newest,),
    )
    with pytest.raises(EvalSetupError, match="snapshots"):
        version_for(seeded, "arctic-s")


@pytest.fixture
def api():
    """Answers each indexVersion with its ranking and model; records the queries asked."""
    answers: dict[str, tuple[list[str], str]] = {}
    asked: list[dict[str, str]] = []

    class Handler(BaseHTTPRequestHandler):
        def do_GET(self):
            params = {k: v[0] for k, v in parse_qs(urlparse(self.path).query).items()}
            asked.append(params)
            keys, model = answers[params["indexVersion"]]
            body = json.dumps(
                {
                    "results": [{"key": k} for k in keys],
                    "indexVersion": int(params["indexVersion"]),
                    "embedModel": model,
                }
            ).encode()
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def log_message(self, *args):
            pass

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    yield f"http://127.0.0.1:{server.server_port}", answers, asked
    server.shutdown()
    server.server_close()


def test_run_experiment_end_to_end(seeded, api, tmp_path):
    url, answers, asked = api
    live_model = seeded.execute(
        "select embed_model from index_version where status = 'live'"
    ).fetchone()[0]
    live, other = as_experiment(seeded, "arctic-s")
    answers[str(live)] = (GOOD, live_model)
    answers[str(other)] = (BAD, "arctic-s")
    exp = Experiment(
        "5.1-test",
        "5.1",
        "Which model?",
        (
            Variant("live-model", "dense", live_model, {}),
            Variant("arctic-s", "dense", "arctic-s", {}),
        ),
    )
    result = run_experiment(seeded, url, exp, QUERIES, LABELS, runs_dir=tmp_path)
    assert {a["q"] for a in asked} == {"pizza"}  # dev queries only
    assert {a["indexVersion"] for a in asked} == {str(live), str(other)}
    control, variant = result.variants
    assert (control.version, variant.version) == (live, other)
    assert control.ndcg.mean == pytest.approx(1.0) and variant.ndcg.mean < 1.0
    assert variant.delta.delta < 0 and result.queries == 1
    assert result.finalists == ["live-model", "arctic-s"]
    saved = sorted(p.name for p in (tmp_path / "5.1-test").iterdir())
    assert len(saved) == 2 and saved[0].startswith("arctic-s-") and saved[0].endswith("-dev.json")


def test_run_tune_end_to_end(seeded, tmp_path):
    from engine.eval.systems import effective_weights
    from engine.eval.tune import TuneSpec, run_tune

    live, live_model = seeded.execute(
        "select id, embed_model from index_version where status = 'live'"
    ).fetchone()
    start = effective_weights()
    d0 = start["dist"]
    # Each dist value gets its own ranking: the start is worse than the best, and the
    # middle value brings in a place no one has graded.
    rankings = {
        d0: BAD,
        d0 + 0.5: ["overture:unlabeled-x", "overture:seed-pizza"],
        d0 + 1.0: GOOD,
    }
    asked = []

    class Handler(BaseHTTPRequestHandler):
        def do_GET(self):
            params = {k: v[0] for k, v in parse_qs(urlparse(self.path).query).items()}
            asked.append(params)
            keys = rankings[json.loads(params["weights"])["dist"]]
            body = json.dumps(
                {
                    "results": [{"key": k} for k in keys],
                    "indexVersion": int(params["indexVersion"]),
                    "embedModel": live_model,
                }
            ).encode()
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def log_message(self, *args):
            pass

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    spec = TuneSpec(
        "5.4-test",
        "5.4",
        "Which?",
        "hybrid",
        live_model,
        start,
        {},
        0.01,
        1,
        {"dist": [d0, d0 + 0.5, d0 + 1.0]},
    )
    try:
        tuned = run_tune(
            seeded, f"http://127.0.0.1:{server.server_port}", spec, QUERIES, LABELS, tmp_path
        )
    finally:
        server.shutdown()
        server.server_close()
    assert {a["q"] for a in asked} == {"pizza"}  # dev queries only
    assert {a["indexVersion"] for a in asked} == {str(live)}
    assert tuned.result.best["dist"] == d0 + 1.0 and tuned.result.best_score == pytest.approx(1.0)
    judged = {t.weights["dist"]: t.judged for t in tuned.tried}
    assert judged == {d0: 1.0, d0 + 0.5: 0.5, d0 + 1.0: 1.0}
    assert [t.weights["dist"] for t in tuned.needs_labels] == [d0 + 0.5]
    saved = sorted(p.name for p in (tmp_path / "5.4-test").iterdir())
    assert len(saved) == 3 and all(p.endswith("-dev.json") for p in saved)
    assert all(t.run_path is not None and t.run_path.is_file() for t in tuned.tried)
    assert tuned.pairs() == {("f01", "overture:unlabeled-x"), ("f01", "overture:seed-pizza")}
