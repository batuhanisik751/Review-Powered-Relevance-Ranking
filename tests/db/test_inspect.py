from datetime import date

import pytest

from engine.db import connect, migrate
from engine.export import osm_members
from engine.index.build import build_index
from engine.ingest.merge import merge
from engine.inspect import format_sample, sample
from engine.sources.base import RawPlace, RawText, load_city
from tests.db.test_build import FakeEmbedder

BOSTON = load_city("boston")


def raw(source, pid, name, lat, lon, **kw):
    return RawPlace(source, pid, name, lat, lon, date(2026, 12, 8), **kw)


RAW = [
    raw("overture", "o1", "Flour Bakery", 42.351271, -71.048783, address="12 Farnsworth St"),
    raw("osm", "node/1", "Flour Bakery", 42.35128, -71.04879, attributes={"wifi": True}),
    raw("osm", "node/2", "Bakey", 42.3621356, -71.0845627, categories=["bakery"]),
    raw("overture", "o3", "Row 34", 42.34958, -71.047649, categories=["seafood_restaurant"]),
]


@pytest.fixture
def conn(fresh_db_url):
    with connect(fresh_db_url, autocommit=True) as conn:
        migrate(conn)
        text = RawText("osm", "node/2", "description", "Babka.")
        build_index(conn, BOSTON, merge(RAW, [text]), FakeEmbedder(), snapshots={"osm": "x"})
        yield conn


def test_inspect_sample_shows_source_records(conn):
    lookup = {(r.source_id, r.source_place_id): r for r in RAW}
    places = sample(conn, n=10, seed=1)
    assert {p["key"] for p in places} == {"overture:o1", "osm:node/2", "overture:o3"}
    assert [p["key"] for p in sample(conn, n=10, seed=1)] == [p["key"] for p in places]
    assert len(sample(conn, n=2, seed=1)) == 2

    out = format_sample(places, lambda s, ref: lookup.get((s, ref)))
    assert '- overture o1: "Flour Bakery"; 12 Farnsworth St' in out
    assert '- osm node/1: "Flour Bakery"; no address; ; {"wifi": true}; 1 m away' in out
    assert "[osm:node/2]" in out and "1 text chunk(s)" in out

    missing = format_sample(places, lambda s, ref: None)
    assert "osm node/1: not in the snapshot" in missing


def test_osm_members_are_from_the_live_version(conn):
    assert osm_members(conn) == [("osm:node/2", "node/2"), ("overture:o1", "node/1")]
    sources = conn.execute("select sources from index_version where status = 'live'").fetchone()
    assert sources[0]["snapshots"] == {"osm": "x"}
