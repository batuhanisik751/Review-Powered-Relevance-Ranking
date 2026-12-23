import json
import math
from pathlib import Path

from engine.areas import (
    build_areas,
    share_covered,
    simplify,
    slug_for,
    suburbs,
    write_areas,
)
from engine.sources.base import load_city

FIXTURES = Path(__file__).parents[1] / "fixtures"
BOSTON = load_city("boston")
LAT, LON = BOSTON.center
M_PER_DEG = 111_320


def at(north_m, east_m):
    """[lon, lat] this many meters from Boston's center."""
    return [LON + east_m / (M_PER_DEG * math.cos(math.radians(LAT))), LAT + north_m / M_PER_DEG]


def box(name, south, west, north, east, inner=()):
    """An outline: a rectangle, in meters from the center."""
    outer = [at(south, west), at(south, east), at(north, east), at(north, west), at(south, west)]
    return {"name": name, "osm": "relation/1", "polygons": [{"outer": outer, "inner": list(inner)}]}


def spots(n, north_m, east_m):
    """n places within a few meters of a spot, as (lat, lon)."""
    points = [at(north_m + i % 7, east_m + i % 5) for i in range(n)]
    return [(lat, lon) for lon, lat in points]


CITY = box("Boston", -5000, -5000, 5000, 5000)


def test_slugs_are_plain_words():
    assert slug_for("North End") == "north-end"
    assert slug_for("Fenway-Kenmore") == "fenway-kenmore"
    assert slug_for("Government Center/Faneuil Hall") == "government-center-faneuil-hall"
    assert slug_for("Québec's Île") == "quebecs-ile"


def test_simplify_drops_points_that_change_nothing():
    straight = [at(0, 0), at(0, 500), at(0, 1000), at(1000, 1000), at(1000, 0), at(0, 0)]
    assert simplify(straight, 10) == [straight[0], *straight[2:]]


def test_simplify_moves_no_point_farther_than_asked():
    # A circle of 1 km radius with 720 points.
    ring = [
        at(1000 * math.sin(math.radians(d / 2)), 1000 * math.cos(math.radians(d / 2)))
        for d in range(720)
    ]
    ring.append(ring[0])
    small = simplify(ring, 10)
    assert small[0] == small[-1] and 8 < len(small) < 60
    # The chords' middles are the farthest a side is from the circle.
    for (x1, y1), (x2, y2) in zip(small, small[1:], strict=False):
        north = ((y1 + y2) / 2 - LAT) * M_PER_DEG
        east = ((x1 + x2) / 2 - LON) * M_PER_DEG * math.cos(math.radians(LAT))
        assert 1000 - math.hypot(north, east) < 10.5


def test_suburbs_reads_outlines_not_points():
    found = {s["name"]: s for s in suburbs(FIXTURES / "osm" / "boston_areas.osm", BOSTON)}
    # Fixture Bay is there as a point too; the squares and neighbourhoods are smaller things.
    assert set(found) == {"Fixture Bay", "Fixture-Kenmore"}
    assert found["Fixture Bay"]["osm"] == "way/100"
    assert found["Fixture-Kenmore"]["osm"] == "relation/200"
    assert len(found["Fixture Bay"]["polygons"][0]["outer"]) == 5


def test_an_area_needs_ten_places_and_biggest_come_first():
    hoods = [box("Small Hood", 0, 0, 100, 100), box("Big Hood", 0, 200, 100, 300)]
    hoods.append(box("Empty Hood", 0, 400, 100, 500))
    towns = [CITY, box("Nextown", 5000, -5000, 9000, 5000), box("Fartown", 9000, 0, 9500, 500)]
    places = (
        spots(10, 50, 50) + spots(12, 50, 250) + spots(9, 50, 450) + spots(30, 7000, 0)
    ) + spots(9, 9100, 100)
    areas = build_areas(hoods, towns, places, BOSTON)
    assert [(a["slug"], a["kind"]) for a in areas] == [
        ("nextown", "town"),
        ("big-hood", "neighborhood"),
        ("small-hood", "neighborhood"),
    ]  # Boston itself is its neighborhoods; Empty Hood has 9 places, Fartown 9


def test_a_neighborhood_of_another_town_is_left_out():
    towns = [CITY, box("Nextown", 5000, -5000, 9000, 5000)]
    hoods = [box("Theirs", 6000, 0, 6100, 100), box("Ours", 0, 0, 100, 100)]
    areas = build_areas(hoods, towns, spots(20, 6050, 50) + spots(20, 50, 50), BOSTON)
    assert sorted(a["slug"] for a in areas) == ["nextown", "ours"]


def test_parts_of_an_outline_with_no_place_are_dropped():
    hood = box("Two Parts", 0, 0, 100, 100)
    hood["polygons"] += box("", 0, 1000, 100, 1100)["polygons"]
    [area] = build_areas([hood], [CITY], spots(10, 50, 50), BOSTON)
    assert len(area["polygons"]) == 1


def test_a_hole_stays_a_hole():
    hole = box("", 40, 40, 60, 60)["polygons"][0]["outer"]
    hood = box("Ring", 0, 0, 1000, 1000, inner=[hole])
    [area] = build_areas([hood], [CITY], spots(10, 500, 500) + spots(3, 50, 50), BOSTON)
    assert len(area["polygons"][0]["inner"]) == 1


def test_a_town_the_data_covers_in_part_says_so():
    bbox = BOSTON.bbox
    inside = box("Inside", 0, 0, 100, 100)
    assert share_covered(inside["polygons"], bbox) == 1.0
    lat = bbox[3]  # the box's north edge
    half = {
        "outer": [[LON, lat - 0.01], [LON + 0.01, lat - 0.01], [LON + 0.01, lat + 0.01]]
        + [[LON, lat + 0.01], [LON, lat - 0.01]],
        "inner": [],
    }
    assert round(share_covered([half], bbox), 6) == 0.5
    places = [(lat - 0.005, LON + 0.005)] * 10
    edge = {"name": "Edge", "osm": "", "polygons": [half]}
    [area] = build_areas([], [CITY, edge], places, BOSTON)
    assert area["partial"] is True


def test_the_file_has_its_license_and_one_line_per_area(tmp_path):
    areas = build_areas([box("Ours", 0, 0, 100, 100)], [CITY], spots(10, 50, 50), BOSTON)
    out = tmp_path / "areas.json"
    write_areas({"boston": areas}, out)
    text = out.read_text()
    data = json.loads(text)
    assert "Open Database License" in " ".join(data["sources"])
    assert data["cities"]["boston"] == areas
    assert [line for line in text.splitlines() if '"slug"' in line] == [
        line for line in text.splitlines() if "ours" in line
    ]
