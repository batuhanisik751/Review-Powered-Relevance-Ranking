import csv
import json
from datetime import UTC, datetime
from pathlib import Path

import pytest

from engine.export import COLUMNS, write_osm_export, write_osm_towns
from engine.sources.base import load_city
from engine.sources.osm import snapshot

FIXTURE = Path(__file__).parents[1] / "fixtures" / "osm" / "boston_sample.osm"


@pytest.fixture
def osm_snapshot(tmp_path):
    return snapshot(
        FIXTURE,
        load_city("boston"),
        tmp_path / "raw",
        data_as_of=datetime(2026, 12, 8, 0, 17, 23, tzinfo=UTC),
        url=None,
    )


def read(path):
    lines = path.read_text(encoding="utf-8").splitlines()
    header = [line for line in lines if line.startswith("#")]
    rows = list(csv.DictReader(line for line in lines if not line.startswith("#")))
    return header, rows


def test_osm_export_has_license_header(osm_snapshot, tmp_path):
    path = write_osm_export([("osm:node/1", "node/5695456136")], osm_snapshot, tmp_path / "out")
    assert path.name == "osm-attributes-2026-12-08.csv"
    header, rows = read(path)
    text = "\n".join(header)
    assert "OpenStreetMap contributors" in text
    assert "https://www.openstreetmap.org/copyright" in text
    assert "Open Database License (ODbL)" in text
    assert "https://opendatacommons.org/licenses/odbl/1-0/" in text
    assert path.read_text().splitlines()[len(header)] == ",".join(COLUMNS)
    assert len(rows) == 1


def test_osm_export_only_osm_members(osm_snapshot, tmp_path):
    members = [("overture:o1", "node/5695456136"), ("osm:way/29514816", "way/29514816")]
    _, rows = read(write_osm_export(members, osm_snapshot, tmp_path))
    # Only the objects the index used; the snapshot's other 14 are left out.
    assert [(r["place_key"], r["osm_type"], r["osm_id"]) for r in rows] == [
        ("overture:o1", "node", "5695456136"),
        ("osm:way/29514816", "way", "29514816"),
    ]
    licks = rows[0]
    assert licks["name"] == "J.P. Licks"
    tags = json.loads(licks["tags_json"])
    assert tags["diet:vegan"] == "yes" and tags["amenity"] == "ice_cream"


def test_osm_export_refuses_unknown_object(osm_snapshot, tmp_path):
    with pytest.raises(ValueError, match="node/1 is in the index but not in snapshot"):
        write_osm_export([("osm:node/1", "node/1")], osm_snapshot, tmp_path / "out")
    # No file that looks finished, and no leftover partial one.
    assert list((tmp_path / "out").iterdir()) == []


def test_osm_towns_export_has_license_header(osm_snapshot, tmp_path):
    # E98: the towns some places get from OSM's boundaries go out under the ODbL too.
    path = write_osm_towns([("overture:o1", "Cambridge")], osm_snapshot, tmp_path / "out")
    assert path.name == "osm-towns-2026-12-08.csv"
    header, rows = read(path)
    assert (
        header[0]
        == "# Data from OpenStreetMap, (c) OpenStreetMap contributors: https://www.openstreetmap.org/copyright"
    )
    assert any("administrative boundaries" in line for line in header)
    assert rows == [{"place_key": "overture:o1", "town": "Cambridge"}]
