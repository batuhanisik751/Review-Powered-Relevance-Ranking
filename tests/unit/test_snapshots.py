from datetime import UTC, datetime

import pytest

from engine.config import ConfigError
from engine.ingest.snapshots import latest_snapshot, make_adapter, new_stamp, take_snapshot
from engine.sources.base import load_city

BOSTON = load_city("boston")


def make(tmp_path, *names, manifest=True):
    for name in names:
        folder = tmp_path / "raw" / "osm" / "boston" / name
        folder.mkdir(parents=True)
        if manifest:
            (folder / "manifest.json").write_text("{}")


def test_latest_snapshot_is_newest_complete_stamp(tmp_path):
    make(tmp_path, "20261101T000000Z", "20261208T120000Z")
    make(tmp_path, "20261209T000000Z", manifest=False)  # crashed before its manifest
    make(tmp_path, "20261210T000000Z.part", "explore")  # unfinished, and not a stamp
    assert latest_snapshot(tmp_path, "osm", BOSTON).name == "20261208T120000Z"


def test_latest_snapshot_none_when_missing(tmp_path):
    assert latest_snapshot(tmp_path, "osm", BOSTON) is None
    make(tmp_path, "explore")
    assert latest_snapshot(tmp_path, "osm", BOSTON) is None


def test_new_stamp_sorts_by_time():
    assert new_stamp(datetime(2026, 12, 8, 23, 17, 42, tzinfo=UTC)) == "20261208T231742Z"


class FakeAdapter:
    id = "osm"

    def __init__(self, fail=False):
        self.fail = fail

    def fetch(self, city, out_dir):
        out_dir.mkdir(parents=True)
        (out_dir / "places.jsonl").write_text("")
        if self.fail:
            raise RuntimeError("network down")
        (out_dir / "manifest.json").write_text("{}")
        return out_dir


def test_take_snapshot_renames_when_done(tmp_path):
    when = datetime(2026, 12, 8, 23, 17, 42, tzinfo=UTC)
    out = take_snapshot(FakeAdapter(), BOSTON, tmp_path, now=when)
    assert out == tmp_path / "raw" / "osm" / "boston" / "20261208T231742Z"
    assert latest_snapshot(tmp_path, "osm", BOSTON) == out


def test_failed_snapshot_leaves_nothing_behind(tmp_path):
    with pytest.raises(RuntimeError, match="network down"):
        take_snapshot(FakeAdapter(fail=True), BOSTON, tmp_path)
    assert list((tmp_path / "raw" / "osm" / "boston").iterdir()) == []
    assert latest_snapshot(tmp_path, "osm", BOSTON) is None


def test_make_adapter(tmp_path):
    assert make_adapter("osm", tmp_path).cache_dir == tmp_path / "cache"
    with pytest.raises(ConfigError, match="unknown source 'yelp'"):
        make_adapter("yelp", tmp_path)


def test_gather_reads_the_given_snapshots(tmp_path, monkeypatch):
    import engine.ingest.merge as merge_mod
    import engine.ingest.snapshots as snaps

    read = []

    class Fake:
        skipped: dict = {}

        def places(self, snapshot):
            read.append(snapshot.name)
            return []

        def texts(self, snapshot):
            return []

    monkeypatch.setattr(snaps, "make_adapter", lambda source, data_dir: Fake())
    monkeypatch.setattr(merge_mod, "merge", lambda places, texts, counts: [])
    old, new = "20261101T000000Z", "20261208T120000Z"
    folders = {}
    for source in snaps.SOURCES:
        for stamp in (old, new):
            folder = snaps.source_dir(tmp_path, source, BOSTON) / stamp
            folder.mkdir(parents=True)
            (folder / "manifest.json").write_text("{}")
        folders[source] = snaps.source_dir(tmp_path, source, BOSTON) / old
    snaps.gather(BOSTON, tmp_path)
    assert set(read) == {new}
    read.clear()
    _, notes = snaps.gather(BOSTON, tmp_path, folders=folders)
    assert set(read) == {old} and set(notes["snapshots"].values()) == {old}


def test_gather_fills_a_missing_city_from_the_osm_towns(tmp_path, monkeypatch):
    import json
    from datetime import date

    import engine.ingest.snapshots as snaps
    from engine.sources.base import RawPlace

    def place(pid, lat, lon, city=None):
        return RawPlace("osm", pid, f"Cafe {pid}", lat, lon, date(2026, 12, 8), city=city)

    rows = [
        place("a", 42.355, -71.065),
        place("b", 42.355, -71.065, "Boston"),
        place("c", 42.40, -71.06),
    ]

    class Fake:
        skipped: dict = {}

        def __init__(self, source):
            self.source = source

        def places(self, snapshot):
            return rows if self.source == "osm" else []

        def texts(self, snapshot):
            return []

    monkeypatch.setattr(snaps, "make_adapter", lambda source, data_dir: Fake(source))
    folders = {}
    for source in snaps.SOURCES:
        folder = tmp_path / source
        folder.mkdir()
        (folder / "manifest.json").write_text("{}")
        folders[source] = folder
    square = [[-71.07, 42.35], [-71.05, 42.35], [-71.05, 42.37], [-71.07, 42.37], [-71.07, 42.35]]
    towns = [
        {"name": "Alphaville", "osm": "relation/200", "polygons": [{"outer": square, "inner": []}]}
    ]
    (folders["osm"] / "towns.json").write_text(json.dumps(towns))
    merged, notes = snaps.gather(BOSTON, tmp_path, folders=folders)
    by_id = {p.primary.source_place_id: p for p in merged}
    assert by_id["a"].town == "Alphaville"
    assert by_id["b"].town is None  # its source gave a city
    assert by_id["c"].town is None  # outside every town
    assert notes["merge"]["city_from_town_boundary"] == 1
