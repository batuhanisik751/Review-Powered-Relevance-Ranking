import hashlib
import json
import math
import struct
from pathlib import Path

import pytest

from engine.config import ConfigError
from engine.gazetteer import (
    area_features,
    build_gazetteer,
    fetch_pinned,
    km_between,
    localities,
    merge_areas,
    neighborhoods,
    normalize,
    read_dbf,
    widened_bbox,
)
from engine.sources.base import load_city

FIXTURES = Path(__file__).parents[1] / "fixtures"
SAMPLE = FIXTURES / "naturalearth" / "sample.dbf"
PAGES = json.loads((FIXTURES / "wikivoyage" / "pages.json").read_text())
BOSTON = load_city("boston")
AREAS = FIXTURES / "osm" / "boston_areas.osm"  # made up: see tests/fixtures/README.md
BOX = widened_bbox(BOSTON, 5)


def offset(north_km, east_km):
    """A point this far from Boston's center, as the fixture was written."""
    lat0, lon0 = BOSTON.center
    return (
        lat0 + north_km / 111.32,
        lon0 + east_km / (111.32 * math.cos(math.radians(lat0))),
    )


def build(local=None):
    rows = list(read_dbf(SAMPLE))
    return build_gazetteer(rows, PAGES, {"boston": local or []}, [BOSTON], 5)


def test_read_dbf_fixture():
    rows = list(read_dbf(SAMPLE))
    (count,) = struct.unpack("<I", SAMPLE.read_bytes()[4:8])
    assert len(rows) == count == 24
    assert rows[0]["name"] == "Colonia del Sacramento"
    assert rows[-1]["name"] == "São Paulo"  # UTF-8 from the .cpg file
    assert {"name", "nameascii", "adm1name", "adm0name", "latitude", "longitude"} <= set(rows[0])


def test_outside_excludes_supported_city():
    rows = {r["name"]: r for r in read_dbf(SAMPLE)}
    assert rows["Boston"]["adm1name"] == "Massachusetts"  # the fixture's Boston is ours
    outside = set(build()["outside"])
    assert "boston" not in outside
    assert "massachusetts" not in outside  # its state contains Boston
    assert {"chicago", "seattle", "worcester"} <= outside


def test_neighborhoods_from_wikivoyage_titles():
    assert neighborhoods(PAGES, BOSTON) == ["fixture edge cases", "roxbury", "south boston"]
    assert build()["cities"]["boston"]["neighborhoods"] == neighborhoods(PAGES, BOSTON)
    combined = [{"title": "Boston/Back Bay-Beacon Hill"}, {"title": "Cambridge/Harvard"}]
    assert neighborhoods(combined, BOSTON) == ["back bay", "back bay beacon hill", "beacon hill"]


def test_localities_need_three_places():
    local = [("A", "Cambridge"), ("B", "cambridge"), ("C", "Cambridge"), ("D", "Somerville")]
    assert localities(local, {"boston"}) == ["cambridge"]
    data = build(local)
    assert data["cities"]["boston"]["localities"] == ["cambridge"]
    assert "cambridge" not in data["outside"]  # a nearby town, not "outside Boston"


def test_names_used_locally_are_dropped():
    assert "paris" in build()["outside"]
    local = [("Paris Creperie", None), ("Cafe de Paris", None)]
    assert "paris" not in build(local)["outside"]
    assert "paris" in build(local[:1])["outside"]  # one use is not enough


def test_names_used_in_local_addresses_are_dropped():
    # Boston streets that are also places elsewhere: "cannoli at hanover" is a Boston search.
    local = [
        ("Bova's Bakery", "Boston", "134 Salem St"),
        ("Mike's Pastry", "Boston", "300 Hanover St"),
        ("Modern Pastry", "Boston", "257 Hanover St"),
    ]
    rows = [
        {
            "name": "Hanover",
            "nameascii": "Hanover",
            "adm1name": "Niedersachsen",
            "adm0name": "Germany",
            "latitude": "52.37",
            "longitude": "9.73",
        }
    ]
    outside = build_gazetteer(rows, PAGES, {"boston": local}, [BOSTON], 5)["outside"]
    assert "hanover" not in outside
    assert "niedersachsen" in outside
    assert (
        "hanover"
        in build_gazetteer(  # one place is not enough
            rows, PAGES, {"boston": local[1:2]}, [BOSTON], 5
        )["outside"]
    )
    # The name and the address are kept apart: "Cafe York" at "1 New St" isn't "new york".
    ny = [{**rows[0], "name": "New York", "nameascii": "New York"}]
    apart = [("Cafe York", "Boston", "1 New St"), ("Deli York", "Boston", "2 New St")]
    assert "new york" in build_gazetteer(ny, PAGES, {"boston": apart}, [BOSTON], 5)["outside"]


def ne_row(name, region, country, lat, lon, pop):
    return {
        "name": name,
        "nameascii": name,
        "adm1name": region,
        "adm0name": country,
        "latitude": str(lat),
        "longitude": str(lon),
        "pop_max": str(pop),
    }


def test_big_cities_used_locally_count_only_after_in():
    # "pizza in new york" means the city, though local places say "New York Pizza"; "near
    # paris" may be a Boston street, so a big city's name used locally counts only after "in".
    local = [
        ("New York Pizza", "Boston", "1 Main St"),
        ("New York Fried Chicken", "Boston", "2 Main St"),
        ("Bova's Bakery", "Boston", "3 Paris St"),
        ("Paris Deli", "Boston", "4 Paris St"),
        ("Salem Deli", "Boston", "5 Salem St"),
        ("Salem Market", "Boston", "6 Salem St"),
    ]
    rows = [
        ne_row("New York", "New York", "United States of America", 40.75, -73.98, 19040000),
        ne_row("Paris", "Île-de-France", "France", 48.87, 2.33, 9904000),
        ne_row("Salem", "Oregon", "United States of America", 44.92, -123.02, 200000),
    ]
    data = build_gazetteer(rows, PAGES, {"boston": local}, [BOSTON], 5)
    assert {"new york", "paris", "salem"}.isdisjoint(data["outside"])
    assert data["outside_after_in"] == ["new york", "paris"]  # Salem is too small
    # Not used locally: an ordinary outside name, not an "after in" one.
    alone = build_gazetteer(rows, PAGES, {"boston": []}, [BOSTON], 5)
    assert {"new york", "paris", "salem"} <= set(alone["outside"])
    assert alone["outside_after_in"] == []


def test_names_are_normalized():
    assert normalize("Café & Bar's, São Paulo") == "cafe and bars sao paulo"
    assert normalize("  Back Bay/Beacon Hill ") == "back bay beacon hill"
    assert normalize("L’Ariana") == "lariana"


def test_area_features_from_osm():
    found: dict[str, list[dict]] = {}
    for f in area_features(AREAS, BOX):
        found.setdefault(f["name"], []).append(f)
    # Not: a place=city node, a point outside the box, a neighbourhood with no name.
    assert set(found) == {
        "Test Hood Point",
        "Fixture Square",
        "Twin Corner",
        "Fixture Bay",
        "Fixture-Kenmore",
    }
    assert found["Test Hood Point"][0]["radius_km"] is None
    assert len(found["Fixture Bay"]) == 2  # a point and a closed way
    way = next(f for f in found["Fixture Bay"] if f["radius_km"] is not None)
    assert km_between(way["lat"], way["lon"], *offset(0, -3)) < 0.05  # a 2 km square
    assert way["radius_km"] == pytest.approx(math.sqrt(4 / math.pi), abs=0.02)  # same area
    (relation,) = found["Fixture-Kenmore"]  # a multipolygon: a 1 km square
    assert km_between(relation["lat"], relation["lon"], *offset(-3, 0)) < 0.05
    assert relation["radius_km"] == pytest.approx(math.sqrt(1 / math.pi), abs=0.02)


def test_merge_areas_prefers_outlines_and_drops_ambiguous_names():
    areas, ambiguous = merge_areas(area_features(AREAS, BOX))
    assert ambiguous == ["twin corner"]  # two points 6+ km apart
    assert areas["fixture bay"]["radius_km"] == pytest.approx(math.sqrt(4 / math.pi), abs=0.02)
    assert areas["fixture square"]["radius_km"] is None


def test_gazetteer_areas_and_district_parts():
    pages = [*PAGES, {"title": "Boston/Fixture-Kenmore"}]
    rows = list(read_dbf(SAMPLE))
    data = build_gazetteer(
        rows, pages, {"boston": []}, [BOSTON], 5, {"boston": area_features(AREAS, BOX)}
    )
    city = data["cities"]["boston"]
    areas = {a["name"]: a for a in city["areas"]}
    assert list(areas) == sorted(areas)
    # The district's whole name is an area, so its parts point at it too.
    assert {k: v for k, v in areas["kenmore"].items() if k != "name"} == {
        k: v for k, v in areas["fixture kenmore"].items() if k != "name"
    }
    assert "fixture" in areas
    assert not {"kenmore", "fixture kenmore"} & set(city["neighborhoods"])
    assert "twin corner" not in areas and "twin corner" not in data["outside"]
    assert any("OpenStreetMap" in note for note in data["sources"])


def test_point_inside_an_outline_is_the_same_place():
    outline = {"name": "Big Hood", "lat": 42.30, "lon": -71.05, "radius_km": 3.0}
    point = {"name": "Big Hood", "lat": 42.32, "lon": -71.05, "radius_km": None}  # 2.2 km
    areas, ambiguous = merge_areas([point, outline])
    assert ambiguous == []
    assert areas["big hood"]["radius_km"] == 3.0


def test_gazetteer_file_has_one_line_per_area(tmp_path):
    from engine.gazetteer import write_gazetteer

    data = {
        "cities": {"x": {"areas": [{"name": "a b", "lat": 1.5, "lon": 2.5, "radius_km": None}]}}
    }
    out = tmp_path / "g.json"
    write_gazetteer(data, out)
    assert '{"name": "a b", "lat": 1.5, "lon": 2.5, "radius_km": null}' in out.read_text()
    assert json.loads(out.read_text()) == data


def test_a_cached_file_matching_its_pin_is_not_fetched_again(tmp_path):
    dest = tmp_path / "places.dbf"
    dest.write_bytes(b"abc")
    calls = []

    def download(url, path):
        calls.append(url)
        path.write_bytes(b"changed")

    fetch_pinned("https://x/places.dbf", dest, hashlib.sha256(b"abc").hexdigest(), download)
    assert calls == []  # no request at all
    dest.write_bytes(b"stale")  # a copy that doesn't match is fetched, then checked
    with pytest.raises(ConfigError, match="changed upstream"):
        fetch_pinned("https://x/places.dbf", dest, hashlib.sha256(b"abc").hexdigest(), download)
    assert calls == ["https://x/places.dbf"]
