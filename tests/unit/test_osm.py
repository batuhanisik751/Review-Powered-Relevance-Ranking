import json
from datetime import UTC, date, datetime
from pathlib import Path

import osmium
import pytest

from engine.config import ConfigError
from engine.sources import osm
from engine.sources.base import load_city
from engine.sources.osm import OsmAdapter, snapshot

FIXTURE = Path(__file__).parents[1] / "fixtures" / "osm" / "boston_sample.osm"
EXTRACT_DATE = datetime(2026, 12, 8, 0, 17, 23, tzinfo=UTC)


@pytest.fixture
def raw(tmp_path):
    return snapshot(
        FIXTURE, load_city("boston"), tmp_path / "raw", data_as_of=EXTRACT_DATE, url=None
    )


def by_id(adapter, raw):
    return {p.source_place_id: p for p in adapter.places(raw)}


def test_osm_maps_tags_to_attributes(raw, tmp_path):
    places = by_id(OsmAdapter(tmp_path), raw)

    licks = places["node/5695456136"]
    assert licks.name == "J.P. Licks"
    assert licks.source_id == "osm"
    assert licks.data_as_of == date(2026, 12, 8)
    assert licks.categories == ["ice_cream"]
    assert licks.address == "36 Davis Square, Somerville"
    assert licks.city == "Somerville"
    assert licks.website == "https://jplicks.com/"
    assert licks.attributes == {
        "vegan": True,
        "gluten_free": True,
        "outdoor_seating": True,
        "wheelchair": "yes",
        "takeout": True,
        "delivery": False,
        "wifi": True,
    }
    assert licks.extra == {"opening_hours": "Mo-Su 11:00-23:00"}

    # cuisine is split on ';' into categories.
    assert places["node/345423146"].categories == ["fast_food", "donut", "coffee_shop"]
    # diet:*=no is kept as False; wheelchair keeps its level.
    assert places["node/1469359647"].attributes == {"vegan": False, "vegetarian": True}
    assert places["node/367777207"].attributes == {"wheelchair": "limited"}
    # A specific seating place (sidewalk) still means outdoor seating.
    assert places["node/847518258"].attributes == {"outdoor_seating": True}
    # Food shops chosen in config/attributes.json are included.
    assert places["node/257537379"].categories == ["bakery"]
    assert places["node/3692244629"].categories == ["chocolate"]


def test_osm_ignores_values_outside_the_wiki_lists(raw, tmp_path):
    adapter = OsmAdapter(tmp_path)
    places = by_id(adapter, raw)
    # diet:vegetarian=limited is a tagging mistake on the wiki; internet_access=yes
    # doesn't say it's wifi. Neither becomes an attribute, and both are counted.
    assert "vegetarian" not in places["node/1532195809"].attributes
    assert "wifi" not in places["node/4738685923"].attributes
    assert adapter.ignored_values == {
        "diet:vegetarian=limited": 1,
        "internet_access=yes": 1,
    }


def test_osm_way_uses_centroid(raw, tmp_path):
    places = by_id(OsmAdapter(tmp_path), raw)
    paddys = places["way/29514816"]
    # Mean of the outline's 4 distinct corners (5 refs, first = last).
    assert (paddys.lat, paddys.lon) == (42.3859253, -71.1311276)
    assert 42.3858386 <= paddys.lat <= 42.3860121
    assert places["way/579008236"].categories == ["fast_food", "sushi"]


def test_osm_skips_unusable_records(raw, tmp_path):
    adapter = OsmAdapter(tmp_path)
    places = by_id(adapter, raw)
    assert len(places) == 14
    assert adapter.skipped == {"no_name": 2}
    # In the fixture but outside the bbox (a restaurant in southern Massachusetts),
    # or not food or drink (a hairdresser): never extracted.
    assert "node/764396209" not in places
    assert "node/7503880217" not in places
    lines = (raw / "places.jsonl").read_text().splitlines()
    assert len(lines) == 16
    assert {json.loads(line)["id"] for line in lines}.isdisjoint({764396209, 7503880217})
    manifest = json.loads((raw / "manifest.json").read_text())
    assert manifest["objects"] == 16
    assert manifest["data_as_of"] == "2026-12-08T00:17:23+00:00"


def test_osm_fetch_uses_the_extract_date(monkeypatch, tmp_path):
    def fake_download(url, dest):
        assert url == "https://download.geofabrik.de/north-america/us/massachusetts-latest.osm.pbf"
        assert dest == tmp_path / "cache" / "osm" / "massachusetts-latest.osm.pbf"
        dest.parent.mkdir(parents=True)
        # osmium picks the format from the file name, so write a real .pbf.
        writer = osmium.SimpleWriter(str(dest))
        for obj in osmium.FileProcessor(str(FIXTURE)):
            writer.add(obj)
        writer.close()
        return EXTRACT_DATE

    monkeypatch.setattr(osm, "download", fake_download)
    out = OsmAdapter(tmp_path / "cache").fetch(load_city("boston"), tmp_path / "raw")
    manifest = json.loads((out / "manifest.json").read_text())
    assert manifest["url"].endswith("massachusetts-latest.osm.pbf")
    assert manifest["data_as_of"] == "2026-12-08T00:17:23+00:00"
    assert manifest["objects"] == 16


def test_osm_fetch_needs_an_extract_url(tmp_path):
    city = load_city("boston")
    no_extract = type(city)(**{**city.__dict__, "osm_extract": None})
    with pytest.raises(ConfigError, match="no osm_extract for 'boston'"):
        OsmAdapter(tmp_path).fetch(no_extract, tmp_path / "raw")


TOWNS = Path(__file__).parents[1] / "fixtures" / "osm" / "boston_towns.osm"


def test_extract_towns_keeps_named_towns_that_overlap_the_city():
    towns = {t["name"]: t for t in osm.extract_towns(TOWNS, load_city("boston"))}
    assert set(towns) == {
        "Alphaville",
        "Betatown",
    }  # not the county, the far town or the unnamed one
    alpha = towns["Alphaville"]
    assert alpha["osm"] == "relation/200"
    assert len(alpha["polygons"]) == 1
    assert len(alpha["polygons"][0]["outer"]) == 5 and len(alpha["polygons"][0]["inner"]) == 1
    assert towns["Betatown"]["osm"] == "way/102"


def test_snapshot_writes_the_towns(tmp_path):
    out = snapshot(TOWNS, load_city("boston"), tmp_path / "raw", data_as_of=EXTRACT_DATE, url=None)
    towns = json.loads((out / osm.TOWNS_FILE).read_text())
    assert sorted(t["name"] for t in towns) == ["Alphaville", "Betatown"]
    assert json.loads((out / "manifest.json").read_text())["towns"] == 2
