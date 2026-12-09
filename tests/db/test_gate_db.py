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
        "insert into index_version (embed_model, dim) values (%s, 384) returning id", (live[1],)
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
    """Answers each indexVersion with the ranking set for it; records indexVersion."""
    rankings: dict[str, list[str]] = {}
    seen: list[str] = []

    class Handler(BaseHTTPRequestHandler):
        def do_GET(self):
            params = {k: v[0] for k, v in parse_qs(urlparse(self.path).query).items()}
            seen.append(params.get("indexVersion", ""))
            keys = rankings[params["indexVersion"]]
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


def test_gate_compares_live_and_building_versions(seeded, api):
    url, rankings, seen = api
    live, new = copy_as_building(seeded)
    assert index_versions(seeded) == (live, new)
    labels = {"f01": {"overture:seed-pizza": 3, "overture:seed-cafe": 0}, "f09": {"x": 3}}
    rankings.update({str(live): GOOD, str(new): BAD})
    result = run_gate(seeded, url, QUERIES, labels)
    assert not result.passed
    assert result.live == pytest.approx(1.0)
    assert result.new == pytest.approx(1 / 1.584963, abs=1e-6)
    assert set(seen) == {str(live), str(new)}
    rankings[str(new)] = GOOD
    assert run_gate(seeded, url, QUERIES, labels).passed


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
