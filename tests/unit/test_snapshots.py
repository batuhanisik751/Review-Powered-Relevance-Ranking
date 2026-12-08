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
