import zlib
from collections import Counter
from dataclasses import replace
from datetime import date

import numpy as np
import pytest

from engine.db import connect, migrate
from engine.index.build import BudgetExceeded, BuildRefused, build_index, format_report
from engine.ingest.merge import merge
from engine.sources.base import RawPlace, RawText, load_city

BOSTON = load_city("boston")
DIM = 384


class FakeEmbedder:
    """Deterministic one-hot vectors; can fail on a given call."""

    key = "fake"
    dim = DIM
    max_tokens = 64

    def __init__(self, fail_on_call: int | None = None):
        self.fail_on_call = fail_on_call
        self.calls = 0

    def count_tokens(self, text):
        return len(text.split()) + 2

    def embed_documents(self, texts):
        self.calls += 1
        if self.calls == self.fail_on_call:
            raise RuntimeError("embedder failed")
        out = np.zeros((len(texts), DIM), dtype=np.float32)
        for i, t in enumerate(texts):
            out[i, zlib.crc32(t.encode()) % DIM] = 1.0
        return out


def raw(source, pid, name, lat, lon, **kw):
    return RawPlace(source, pid, name, lat, lon, date(2026, 12, 8), **kw)


def sample_places(tag=""):
    places = [
        raw("overture", f"o1{tag}", "Flour Bakery", 42.351271, -71.048783, categories=["bakery"]),
        raw(
            "osm",
            f"node/1{tag}",
            "Flour Bakery",
            42.35128,
            -71.04879,
            categories=["bakery"],
            attributes={"wifi": True},
        ),
        raw(
            "wikivoyage",
            f"Boston/South Boston#Flour Bakery{tag}",
            "Flour Bakery",
            42.35127,
            -71.04878,
            categories=["eat"],
        ),
        raw("osm", f"node/2{tag}", "Bakey", 42.3621356, -71.0845627, categories=["bakery"]),
    ]
    texts = [
        RawText(
            "wikivoyage",
            f"Boston/South Boston#Flour Bakery{tag}",
            "description",
            "French pastries and sandwiches. " * 30,  # longer than the fake 64-token limit
        ),
        RawText(
            "wikivoyage",
            "Boston/Cambridge#Bakey",
            "description",
            "Babka bakery.",
            name="Bakey",
        ),
    ]
    return merge(places, texts)


@pytest.fixture
def conn(fresh_db_url):
    with connect(fresh_db_url, autocommit=True) as conn:
        migrate(conn)
        yield conn


def live_version(conn):
    row = conn.execute("select id from index_version where status = 'live'").fetchone()
    return row and row[0]


def hours_places(*texts):
    """An OpenStreetMap place for each opening_hours text (None: no such tag)."""
    return merge(
        [
            raw("osm", f"node/{i}", f"Cafe {i}", 42.35 + i / 100, -71.06, categories=["cafe"])
            if text is None
            else raw(
                "osm",
                f"node/{i}",
                f"Cafe {i}",
                42.35 + i / 100,
                -71.06,
                categories=["cafe"],
                extra={"opening_hours": text},
            )
            for i, text in enumerate(texts)
        ],
        [],
    )


def test_build_keeps_the_hours_as_written_and_as_a_week(conn):
    texts = ("Mo 08:00-15:00; Su 18:00-01:00", "off", '"temporarily closed"', None)
    report = build_index(conn, BOSTON, hours_places(*texts), FakeEmbedder())

    rows = conn.execute("select opening_hours, open_minutes::text from place order by key")
    assert rows.fetchall() == [
        ("Mo 08:00-15:00; Su 18:00-01:00", "{[0,60),[480,900),[9720,10080)}"),
        ("off", "{}"),  # known never to be open, which is not the same as unknown
        ('"temporarily closed"', None),
        (None, None),
    ]
    assert (report.hours_listed, report.hours_read) == (3, 2)
    assert "opening hours: 2 of the 3 places that list them read" in format_report(report)
    # They change every search's words and vectors if they get into the text (decision F.35).
    chunks = [text for (text,) in conn.execute("select text from chunk")]
    assert chunks and not any(":00" in text or "closed" in text for text in chunks)


def test_a_merged_place_has_its_openstreetmap_records_hours(conn):
    places = [
        raw("overture", "o1", "Flour Bakery", 42.351271, -71.048783),
        raw(
            "osm",
            "node/1",
            "Flour Bakery",
            42.35128,
            -71.04879,
            extra={"opening_hours": "Mo 08:00-15:00"},
        ),
    ]
    build_index(conn, BOSTON, merge(places, []), FakeEmbedder())
    assert conn.execute("select key, opening_hours from place").fetchall() == [
        ("overture:o1", "Mo 08:00-15:00")
    ]


def test_build_loads_places_and_chunks(conn):
    report = build_index(conn, BOSTON, sample_places(), FakeEmbedder(), batch_size=4)

    assert live_version(conn) == report.version_id
    assert report.places == 2
    assert report.counts_by_source == {"osm": 2, "overture": 1, "wikivoyage": 1}
    assert report.data_as_of == {
        "overture": "2026-12-08",
        "osm": "2026-12-08",
        "wikivoyage": "2026-12-08",
    }
    places = dict(conn.execute("select key, attributes from place").fetchall())
    assert places == {"overture:o1": {"wifi": True}, "osm:node/2": {}}
    # Every place is in the city's box, so in its state and country (E96).
    regions = conn.execute("select distinct region, country from place").fetchall()
    assert regions == [("Massachusetts", "US")]
    assert conn.execute("select count(*) from place_source").fetchone()[0] == 4

    kinds = Counter(k for (k,) in conn.execute("select kind from chunk"))
    assert kinds["profile"] == 2
    assert kinds["description"] > 2  # the long description was split, not cut
    assert report.chunks == sum(kinds.values())
    assert conn.execute("select count(*) from chunk where embedding is null").fetchone()[0] == 0

    # Wikivoyage text keeps its source record for the CC BY-SA credit, even when it
    # was matched to an OSM-only place by name.
    refs = set(
        conn.execute(
            "select p.key, c.source_id, c.source_ref from chunk c "
            "join place p on p.id = c.place_id where c.kind = 'description'"
        ).fetchall()
    )
    assert refs == {
        ("overture:o1", "wikivoyage", "Boston/South Boston#Flour Bakery"),
        ("osm:node/2", "wikivoyage", "Boston/Cambridge#Bakey"),
    }
    full = " ".join(
        t
        for (t,) in conn.execute(
            "select text from chunk where kind = 'description' and source_ref like '%%Flour%%' "
            "order by position"
        )
    )
    assert full.split() == ("French pastries and sandwiches. " * 30).split()
    licenses = dict(conn.execute("select id, license from source"))
    assert licenses["wikivoyage"] == "CC BY-SA 4.0"
    assert "index version" in format_report(report)


def test_build_marks_towns_from_the_osm_boundaries(conn):
    # E98: those town names are OpenStreetMap data, so the ODbL export lists them.
    from engine.export import osm_towns

    places = sample_places()
    bakey = next(p for p in places if p.key == "osm:node/2")
    bakey.town = "Cambridge"
    build_index(conn, BOSTON, places, FakeEmbedder())
    flags = dict(conn.execute("select key, town_from_osm from place").fetchall())
    assert flags == {"overture:o1": False, "osm:node/2": True}
    assert osm_towns(conn) == [("osm:node/2", "Cambridge")]


def test_failed_build_keeps_live_version(conn):
    first = build_index(conn, BOSTON, sample_places(), FakeEmbedder())
    with pytest.raises(RuntimeError, match="embedder failed"):
        build_index(conn, BOSTON, sample_places("b"), FakeEmbedder(fail_on_call=2), batch_size=2)

    assert live_version(conn) == first.version_id
    assert conn.execute("select count(*) from index_version").fetchone()[0] == 1
    keys = {k for (k,) in conn.execute("select key from place")}
    assert keys == {"overture:o1", "osm:node/2"}


def test_stale_building_version_is_cleaned_up(conn):
    stale = conn.execute(
        "insert into index_version (embed_model, dim) values ('fake', 384) returning id"
    ).fetchone()[0]
    conn.execute(
        "insert into source (id, name, license, attribution, url) "
        "values ('osm', 'x', 'x', 'x', 'x')"
    )
    conn.execute(
        "insert into place (index_version, key, source_id, source_place_id, name, lat, lon, "
        "data_as_of) values (%s, 'osm:node/9', 'osm', 'node/9', 'Half built', 42.35, -71.06, "
        "'2026-12-08')",
        (stale,),
    )
    report = build_index(conn, BOSTON, sample_places(), FakeEmbedder())
    versions = conn.execute("select id, status from index_version").fetchall()
    assert versions == [(report.version_id, "live")]
    assert conn.execute("select count(*) from place where key = 'osm:node/9'").fetchone()[0] == 0


def test_size_budget_guard(conn):
    first = build_index(conn, BOSTON, sample_places(), FakeEmbedder())
    with pytest.raises(BudgetExceeded) as info:
        build_index(conn, BOSTON, sample_places("b"), FakeEmbedder(), budget_bytes=1)
    message = str(info.value)
    assert "live version is unchanged" in message
    for table in ("place", "place_source", "chunk"):
        assert f"{table} " in message and " MB" in message
    assert live_version(conn) == first.version_id
    assert conn.execute("select count(*) from index_version").fetchone()[0] == 1


def test_rebuild_replaces_live_version(conn):
    first = build_index(conn, BOSTON, sample_places(), FakeEmbedder())
    second = build_index(conn, BOSTON, sample_places("b"), FakeEmbedder())
    assert second.version_id != first.version_id
    # The old version is kept, retired, for `engine index rollback` (decision 8.6).
    assert conn.execute("select id, status from index_version order by id").fetchall() == [
        (first.version_id, "retired"),
        (second.version_id, "live"),
    ]
    keys = {
        k
        for (k,) in conn.execute(
            "select key from place where index_version = %s", (second.version_id,)
        )
    }
    assert keys == {"overture:o1b", "osm:node/2b"}


def test_build_needs_autocommit(fresh_db_url):
    with connect(fresh_db_url) as conn, pytest.raises(ValueError, match="autocommit"):
        build_index(conn, BOSTON, [], FakeEmbedder())


def test_shrunken_build_is_refused(conn):
    first = build_index(conn, BOSTON, sample_places(), FakeEmbedder())
    smaller = [p for p in sample_places("b") if p.key != "osm:node/2b"]
    with pytest.raises(BuildRefused, match="1 places, the live one 2"):
        build_index(conn, BOSTON, smaller, FakeEmbedder())
    assert live_version(conn) == first.version_id
    assert conn.execute("select count(*) from index_version").fetchone()[0] == 1
    forced = build_index(conn, BOSTON, smaller, FakeEmbedder(), force=True)
    assert live_version(conn) == forced.version_id


def test_missing_source_is_refused(conn):
    with pytest.raises(BuildRefused, match="no places from wikivoyage"):
        build_index(
            conn,
            BOSTON,
            [p for p in sample_places() if p.key == "osm:node/2"],
            FakeEmbedder(),
            expect_sources=("osm", "wikivoyage"),
        )
    assert live_version(conn) is None
    assert conn.execute("select count(*) from index_version").fetchone()[0] == 0


def test_fetch_times_only_change_on_success(conn):
    build_index(conn, BOSTON, sample_places(), FakeEmbedder(), fetched_at={"osm": "2026-12-01"})
    with pytest.raises(BudgetExceeded):
        build_index(
            conn,
            BOSTON,
            sample_places("b"),
            FakeEmbedder(),
            budget_bytes=1,
            fetched_at={"osm": "2026-12-08"},
        )
    (when,) = conn.execute("select fetched_at::date::text from source where id = 'osm'").fetchone()
    assert when == "2026-12-01"


def test_build_without_switch_leaves_building(conn):
    first = build_index(conn, BOSTON, sample_places(), FakeEmbedder())
    second = build_index(
        conn,
        BOSTON,
        sample_places("b"),
        FakeEmbedder(),
        switch=False,
        fetched_at={"osm": "2026-12-05T00:00:00+00:00"},
    )
    assert live_version(conn) == first.version_id
    status = conn.execute(
        "select status from index_version where id = %s", (second.version_id,)
    ).fetchone()[0]
    assert status == "building"
    assert not second.live
    complete = conn.execute(
        "select sources -> 'complete' from index_version where id = %s", (second.version_id,)
    ).fetchone()[0]
    assert complete is True
    osm = conn.execute("select fetched_at from source where id = 'osm'").fetchone()[0]
    assert osm is None


def test_promote_switches_and_applies_fetched_at(conn):
    from engine.index.build import promote

    first = build_index(conn, BOSTON, sample_places(), FakeEmbedder())
    second = build_index(
        conn,
        BOSTON,
        sample_places("b"),
        FakeEmbedder(),
        switch=False,
        fetched_at={"osm": "2026-12-05T00:00:00+00:00"},
    )
    assert promote(conn) == second.version_id
    assert live_version(conn) == second.version_id
    versions = dict(conn.execute("select id, status from index_version").fetchall())
    # The old version is kept, retired, for `engine index rollback` (decision 8.6).
    assert versions == {first.version_id: "retired", second.version_id: "live"}
    osm = conn.execute("select fetched_at from source where id = 'osm'").fetchone()[0]
    assert osm.isoformat().startswith("2026-12-05")


def test_promote_refuses_an_unfinished_version(conn):
    from engine.index.build import promote

    first = build_index(conn, BOSTON, sample_places(), FakeEmbedder())
    # A crashed build whose own cleanup failed too: still 'building', never completed.
    conn.execute("insert into index_version (embed_model, dim) values ('fake', 384)")
    with pytest.raises(BuildRefused, match="no building version"):
        promote(conn)
    assert live_version(conn) == first.version_id


def test_promote_without_building_is_refused(conn):
    from engine.index.build import promote

    build_index(conn, BOSTON, sample_places(), FakeEmbedder())
    with pytest.raises(BuildRefused, match="no building version"):
        promote(conn)


def test_build_keeps_experiment_versions(conn):
    build_index(conn, BOSTON, sample_places(), FakeEmbedder())
    exp = build_index(conn, BOSTON, sample_places("e"), FakeEmbedder(), experiment=True)
    status = conn.execute(
        "select status from index_version where id = %s", (exp.version_id,)
    ).fetchone()[0]
    assert status == "experiment" and not exp.live
    # Later builds, switched or not, delete only leftover 'building' versions.
    build_index(conn, BOSTON, sample_places("b"), FakeEmbedder())
    build_index(conn, BOSTON, sample_places("c"), FakeEmbedder(), switch=False)
    places = conn.execute(
        "select count(*) from place where index_version = %s", (exp.version_id,)
    ).fetchone()[0]
    assert places == len(sample_places("e"))


def test_experiment_build_keeps_a_waiting_version(conn):
    build_index(conn, BOSTON, sample_places(), FakeEmbedder())
    waiting = build_index(conn, BOSTON, sample_places("w"), FakeEmbedder(), switch=False)
    crashed = conn.execute(
        "insert into index_version (embed_model, dim, sources) values ('minilm', 384, '{}') "
        "returning id"
    ).fetchone()[0]
    build_index(conn, BOSTON, sample_places("e"), FakeEmbedder(), experiment=True)
    left = dict(conn.execute("select id, status from index_version").fetchall())
    assert left.get(waiting.version_id) == "building"  # still there for the gate and promote
    assert crashed not in left  # a crashed build's leftover is still cleared


def test_experiment_build_leaves_fetch_times_alone(conn):
    build_index(conn, BOSTON, sample_places(), FakeEmbedder())
    build_index(
        conn,
        BOSTON,
        sample_places("e"),
        FakeEmbedder(),
        experiment=True,
        fetched_at={"osm": "2026-12-05T00:00:00+00:00"},
    )
    assert conn.execute("select fetched_at from source where id = 'osm'").fetchone()[0] is None


def test_experiment_version_never_promoted(conn):
    from engine.eval.gate import index_versions
    from engine.index.build import promote

    first = build_index(conn, BOSTON, sample_places(), FakeEmbedder())
    exp = build_index(conn, BOSTON, sample_places("e"), FakeEmbedder(), experiment=True)
    with pytest.raises(BuildRefused, match="no building version"):
        promote(conn)
    with pytest.raises(BuildRefused):
        promote(conn, exp.version_id)
    assert live_version(conn) == first.version_id
    assert index_versions(conn) == (first.version_id, None)


def test_drop_experiments(conn):
    from engine.index.build import drop_experiments

    first = build_index(conn, BOSTON, sample_places(), FakeEmbedder())
    build_index(conn, BOSTON, sample_places("e"), FakeEmbedder(), experiment=True)
    assert drop_experiments(conn) == 1
    assert [v for (v,) in conn.execute("select id from index_version")] == [first.version_id]
    assert drop_experiments(conn) == 0


def test_drop_experiments_command(conn, fresh_db_url, monkeypatch, capsys):
    from engine.cli import main

    build_index(conn, BOSTON, sample_places(), FakeEmbedder())
    build_index(conn, BOSTON, sample_places("e"), FakeEmbedder(), experiment=True)
    monkeypatch.setenv("DATABASE_URL", fresh_db_url)
    assert main(["index", "drop-experiments"]) == 0
    assert "dropped 1 experiment version" in capsys.readouterr().out


def test_a_town_from_the_boundaries_fills_a_missing_city(conn):
    places = sample_places()
    by_key = {p.key: p for p in places}
    by_key["osm:node/2"].town = "Cambridge"  # no source gave Bakey a city
    by_key["overture:o1"].town = "Ignored"  # a source's city comes first
    by_key["overture:o1"].primary = replace(by_key["overture:o1"].primary, city="Boston")
    build_index(conn, BOSTON, places, FakeEmbedder(), batch_size=4)
    cities = dict(conn.execute("select key, city from place").fetchall())
    assert cities == {"overture:o1": "Boston", "osm:node/2": "Cambridge"}
