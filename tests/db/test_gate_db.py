import json
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

import pytest

from engine.eval.gate import index_versions, run_gate
from engine.eval.queries import Query

QUERIES = [
    Query("f01", "pizza", "boston", ("cuisine",), "dev", None),
    Query("f09", "cafe", "boston", ("cuisine",), "test", None),
]
GOOD = ["overture:seed-pizza", "overture:seed-cafe"]
BAD = ["overture:seed-cafe", "overture:seed-pizza"]


def copy_as_building(conn) -> tuple[int, int]:
    """A building version with the live version's places (keys and members)."""
    live = conn.execute(
        "select id, embed_model from index_version where status = 'live'"
    ).fetchone()
    new = conn.execute(
        "insert into index_version (embed_model, dim, sources) "
        """values (%s, 384, '{"complete": true}') returning id""",
        (live[1],),
    ).fetchone()[0]
    conn.execute(
        "insert into place (index_version, key, source_id, source_place_id, name, lat, lon, "
        "data_as_of) select %s, key, source_id, source_place_id, name, lat, lon, data_as_of "
        "from place where index_version = %s",
        (new, live[0]),
    )
    conn.execute(
        "insert into place_source (place_id, index_version, source_id, source_place_id) "
        "select id, index_version, source_id, source_place_id from place where index_version = %s",
        (new,),
    )
    return live[0], new


@pytest.fixture
def api():
    """Answers each indexVersion with the ranking set for it (a list, or a dict by query
    text); records indexVersion."""
    rankings: dict[str, list[str] | dict[str, list[str]]] = {}
    seen: list[str] = []

    class Handler(BaseHTTPRequestHandler):
        def do_GET(self):
            params = {k: v[0] for k, v in parse_qs(urlparse(self.path).query).items()}
            seen.append(params.get("indexVersion", ""))
            keys = rankings[params["indexVersion"]]
            if isinstance(keys, dict):
                keys = keys.get(params["q"], [])
            body = json.dumps(
                {"results": [{"key": k} for k in keys], "indexVersion": int(params["indexVersion"])}
            ).encode()
            self.send_response(200)
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def log_message(self, *args):
            pass

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    yield f"http://127.0.0.1:{server.server_port}", rankings, seen
    server.shutdown()
    server.server_close()


def test_gate_compares_live_and_building_versions(seeded, api, tmp_path):
    url, rankings, seen = api
    live, new = copy_as_building(seeded)
    assert index_versions(seeded) == (live, new)
    labels = {"f01": {"overture:seed-pizza": 3, "overture:seed-cafe": 0}, "f09": {"x": 3}}
    rankings.update({str(live): GOOD, str(new): BAD})
    result = run_gate(seeded, url, QUERIES, labels, runs_dir=tmp_path)
    assert not result.passed
    assert result.live == pytest.approx(1.0)
    assert result.new == pytest.approx(1 / 1.584963, abs=1e-6)
    assert result.queries == 1
    assert result.live_judged == result.new_judged == pytest.approx(1.0)
    assert result.live_orphans == result.new_orphans == 1  # f09's label, a test query's
    assert set(seen) == {str(live), str(new)}
    assert len(list(tmp_path.glob("*.json"))) == 2
    rankings[str(new)] = GOOD
    assert run_gate(seeded, url, QUERIES, labels).passed


def test_gate_fails_when_every_label_is_orphaned_in_the_new_version(seeded, api):
    url, rankings, _ = api
    live, new = copy_as_building(seeded)
    seeded.execute("delete from place where index_version = %s", (new,))
    labels = {"f01": {"overture:seed-pizza": 3, "overture:seed-cafe": 0}}
    rankings.update({str(live): GOOD, str(new): []})
    result = run_gate(seeded, url, QUERIES, labels)
    assert not result.passed and result.new is None
    assert result.new_orphans == 2


def test_gate_compares_the_same_queries(seeded, api):
    url, rankings, _ = api
    live, new = copy_as_building(seeded)
    queries = [QUERIES[0], Query("f02", "noodles", "boston", ("dish",), "dev", None)]
    labels = {
        "f01": {"overture:seed-pizza": 3, "overture:seed-cafe": 0},
        "f02": {"overture:seed-noodles": 3},
    }
    # Live: f01 perfect, f02 misses (0.0), mean 0.5. New: f01 worse (0.63), and f02's only
    # labeled place is gone, so f02 can't be scored. Over f01 alone the new version is worse.
    seeded.execute(
        "delete from place where index_version = %s and key = 'overture:seed-noodles'", (new,)
    )
    rankings.update(
        {
            str(live): {"pizza": GOOD, "noodles": ["overture:seed-repair"]},
            str(new): {"pizza": BAD, "noodles": ["overture:seed-repair"]},
        }
    )
    result = run_gate(seeded, url, queries, labels)
    assert result.queries == 1
    assert result.live == pytest.approx(1.0)
    assert not result.passed


def test_unfinished_building_version_is_not_gated(seeded):
    seeded.execute("insert into index_version (embed_model, dim) values ('minilm', 384)")
    live, building = index_versions(seeded)
    assert live is not None and building is None


def test_gate_follows_member_keys_in_the_new_version(seeded, api):
    url, rankings, _ = api
    live, new = copy_as_building(seeded)
    # In the new version the pizza place is merged under another key; its old key is a member.
    seeded.execute(
        "update place set key = 'osm:node/77' where index_version = %s and key = %s",
        (new, "overture:seed-pizza"),
    )
    labels = {"f01": {"overture:seed-pizza": 3, "overture:seed-cafe": 0}}
    rankings.update({str(live): GOOD, str(new): ["osm:node/77", "overture:seed-cafe"]})
    result = run_gate(seeded, url, QUERIES, labels)
    assert result.passed and result.new == pytest.approx(1.0)


def test_gate_without_building_version_is_refused(seeded, api):
    from engine.eval.systems import EvalSetupError

    url, _, _ = api
    with pytest.raises(EvalSetupError, match="--no-switch"):
        run_gate(seeded, url, QUERIES, {"f01": {"overture:seed-pizza": 3}})


def test_new_versions_places_can_be_pooled_and_labeled(seeded):
    from engine.eval.places import alias_map, place_cards
    from engine.eval.pool import label_status

    live, new = copy_as_building(seeded)
    seeded.execute(
        "insert into place (index_version, key, source_id, source_place_id, name, lat, lon, "
        "data_as_of) values (%s, 'osm:node/500', 'osm', 'node/500', 'New Spot', 42.36, -71.06, "
        "'2026-12-08')",
        (new,),
    )
    seeded.execute(
        "insert into place_source (place_id, index_version, source_id, source_place_id) "
        "select id, index_version, source_id, source_place_id from place where key = 'osm:node/500'"
    )
    pool = {("f01", "osm:node/500")}
    on_live = label_status(pool, {}, alias_map(seeded), {"f01"})
    assert on_live.missing == 1 and on_live.pending == []
    on_new = label_status(pool, {}, alias_map(seeded, new), {"f01"})
    assert on_new.pending == [("f01", "osm:node/500")]
    assert place_cards(seeded, ["osm:node/500"], "pizza", version=new)["osm:node/500"].name == (
        "New Spot"
    )
