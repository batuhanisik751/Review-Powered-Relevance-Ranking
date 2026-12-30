import json
import math
from pathlib import Path

import pytest

from engine.config import CONFIG_DIR
from engine.sources.base import load_city
from engine.stations import build_stations, clean_name, line_of, read_osm, write_stations

BOSTON = load_city("boston")
LAT, LON = BOSTON.center
M_PER_DEG = 111_320


def at(north_m, east_m):
    """(lat, lon) this many meters from Boston's center."""
    return LAT + north_m / M_PER_DEG, LON + east_m / (M_PER_DEG * math.cos(math.radians(LAT)))


class Osm:
    """A small OpenStreetMap file, written by hand."""

    def __init__(self):
        self.nodes, self.ways, self.relations, self.next = [], [], [], 1

    def _id(self):
        self.next += 1
        return self.next

    @staticmethod
    def _tags(tags):
        return "".join(f'<tag k="{k}" v="{v}"/>' for k, v in tags.items())

    def node(self, spot, **tags):
        i, (lat, lon) = self._id(), at(*spot)
        pt = {k.replace("__", ":"): v for k, v in tags.items()}
        self.nodes.append(f'<node id="{i}" lat="{lat}" lon="{lon}">{self._tags(pt)}</node>')
        return "node", i

    def square(self, spot, half_m=40, **tags):
        n, e = spot
        corners = [(n - half_m, e - half_m), (n - half_m, e + half_m)]
        corners += [(n + half_m, e + half_m), (n + half_m, e - half_m)]
        refs = [self.node(c)[1] for c in corners]
        i = self._id()
        nds = "".join(f'<nd ref="{r}"/>' for r in [*refs, refs[0]])
        self.ways.append(f'<way id="{i}">{nds}{self._tags(tags)}</way>')
        return "way", i

    def route(self, stops, role="stop", **tags):
        members = "".join(f'<member type="{t}" ref="{r}" role="{role}"/>' for t, r in stops)
        tags = {"type": "route", "network": "MBTA", **tags}
        self.relations.append(f'<relation id="{self._id()}">{members}{self._tags(tags)}</relation>')

    def write(self, tmp_path) -> Path:
        path = tmp_path / "small.osm"
        body = "".join(self.nodes + self.ways + self.relations)
        path.write_text(f'<?xml version="1.0"?><osm version="0.6">{body}</osm>')
        return path


def station(osm, name, spot, **tags):
    return osm.node(spot, railway="station", network="MBTA", name=name, **tags)


def stop(osm, spot, **tags):
    return osm.node(spot, public_transport="stop_position", **tags)


RED = {"route": "subway", "ref": "Red", "colour": "#DA291C"}


def built(osm, tmp_path):
    lines, stations = build_stations(read_osm(osm.write(tmp_path), BOSTON))
    return lines, {s["name"]: s for s in stations}


def test_a_name_loses_the_word_station_unless_it_is_half_the_name():
    assert clean_name("Back Bay Station") == "Back Bay"
    assert clean_name("South Station") == "South Station"
    assert clean_name("Park Street") == "Park Street"


@pytest.mark.parametrize(
    ("route", "ref", "line"),
    [
        ("subway", "Red", "red"),
        ("light_rail", "Green-B", "green"),
        ("light_rail", "Mattapan", "mattapan"),
        ("train", "CR-Needham", "commuter-rail"),
        ("bus", "SL4", "silver"),
        ("bus", "SLW", "silver"),
        ("bus", "SLOOP", None),
        ("bus", "39", None),
        ("train", "Acela", None),
        ("subway", None, None),
    ],
)
def test_which_line_a_route_belongs_to(route, ref, line):
    assert line_of(route, ref) == line


def test_a_station_gets_the_lines_that_stop_at_it(tmp_path):
    osm = Osm()
    station(osm, "Twin Hub", (0, 0))
    station(osm, "Next Door", (0, 250))
    # A stop that says its station's name counts for that one, even with another one closer;
    # one with no name counts for the nearest.
    osm.route([stop(osm, (0, 200), name="Twin Hub"), stop(osm, (0, 260))], **RED)
    osm.route([stop(osm, (0, 5))], route="light_rail", ref="Green-D", colour="#00843D")
    osm.route([stop(osm, (0, 5))], route="light_rail", ref="Green-E", colour="#00843D")
    lines, stations = built(osm, tmp_path)
    assert stations["Twin Hub"]["lines"] == ["red", "green"]
    assert stations["Next Door"]["lines"] == ["red"]
    assert lines == {
        "red": {"name": "Red Line", "color": "#DA291C"},
        "green": {"name": "Green Line", "color": "#00843D"},
    }


def test_a_station_no_line_stops_at_is_left_out(tmp_path):
    osm = Osm()
    station(osm, "Real", (0, 0))
    osm.node((3000, 0), railway="station", network="Museum", name="Museum Railway", train="yes")
    station(osm, "Closed Subway", (6000, 0), subway="yes", train="yes")
    osm.node((3000, 500), public_transport="station", name="Ferry Landing")
    osm.route([stop(osm, (0, 0)), stop(osm, (3000, 400))], **RED)  # the second is by neither
    _, stations = built(osm, tmp_path)
    assert list(stations) == ["Real"]


def test_a_train_stop_no_route_lists_is_on_the_commuter_rail(tmp_path):
    """The mapped routes of some lines list only a few of their stops (Chelsea's, 2026-12)."""
    osm = Osm()
    station(osm, "Listed", (0, 0))
    station(osm, "Left Out", (3000, 0))
    osm.route([stop(osm, (0, 0))], route="train", ref="CR-Haverhill", colour="#80276C")
    osm.node((3000, 90), railway="stop", train="yes", network="MBTA", name="Left Out")
    osm.node((0, 90), railway="stop", subway="yes", network="MBTA", name="Listed")
    station(osm, "No Stops Mapped", (6000, 0), train="yes")
    _, stations = built(osm, tmp_path)
    assert stations["No Stops Mapped"]["lines"] == ["commuter-rail"]
    assert stations["Left Out"]["lines"] == ["commuter-rail"]
    assert stations["Listed"]["lines"] == ["commuter-rail"]


def test_a_station_mapped_twice_is_one_and_an_outline_gives_its_middle(tmp_path):
    osm = Osm()
    station(osm, "Harbor", (0, 0))
    osm.square((100, 0), railway="station", network="MBTA", name="Harbor Station")
    osm.route([stop(osm, (0, 0), name="Harbor")], **RED)
    _, stations = built(osm, tmp_path)
    assert list(stations) == ["Harbor"]
    lat, lon = at(50, 0)
    assert stations["Harbor"]["lat"] == pytest.approx(lat, abs=2e-5)
    assert stations["Harbor"]["lon"] == pytest.approx(lon, abs=2e-5)


def test_a_silver_line_stop_counts_for_a_station_it_names_or_a_bus_station(tmp_path):
    osm = Osm()
    osm.node((0, 0), public_transport="station", network="MBTA", name="Dockside")
    osm.node((5000, 0), public_transport="station", bus="yes", name="Corner Square Station")
    osm.node((8000, 0), public_transport="station", name="Ferry Landing")
    station(osm, "Uptown", (2000, 0))
    osm.route([stop(osm, (2000, 0))], **RED)
    osm.route(
        [stop(osm, (0, 30), name="Dockside Station"), stop(osm, (2000, 60), name="Elm St")]
        + [stop(osm, (5000, 60), name="Corner Station"), stop(osm, (8000, 60), name="Pier St")],
        role="platform",
        route="bus",
        ref="SL2",
        colour="#7C878E",
    )
    _, stations = built(osm, tmp_path)
    assert stations["Dockside"]["lines"] == ["silver"]
    assert stations["Corner Square"]["lines"] == ["silver"]
    assert "Ferry Landing" not in stations
    assert stations["Uptown"]["lines"] == ["red"]  # a bus stop down the street isn't the station


def test_the_names_people_type(tmp_path):
    osm = Osm()
    spots = {"Kendall/MIT": 0, "Elm Street": 3000, "Broadway": 6000, "Union Square": 9000}
    spots["Government Center"] = 12000
    for name, north in spots.items():
        extra = {"alt_name": "Gov&apos;t Ctr"} if name.startswith("Gov") else {}
        station(osm, name, (north, 0), **extra)
    osm.node((0, 0), place="square", name="Union Square")  # another one, 9 km away
    osm.node((12100, 0), place="square", name="Government Center")  # the same place
    osm.route([stop(osm, (north, 0)) for north in spots.values()], **RED)
    _, stations = built(osm, tmp_path)
    assert stations["Kendall/MIT"]["names"] == ["kendall mit", "kendall", "mit"]
    assert stations["Kendall/MIT"]["needs_word"] == []
    # A street runs on far past its station, and another square has the same name.
    assert stations["Elm Street"]["needs_word"] == ["elm street"]
    assert stations["Broadway"]["needs_word"] == ["broadway"]
    assert stations["Union Square"]["needs_word"] == ["union square"]
    assert stations["Government Center"]["names"] == ["government center", "govt ctr"]
    assert stations["Government Center"]["needs_word"] == []


def test_the_square_beside_a_station_is_a_name_for_it(tmp_path):
    osm = Osm()
    station(osm, "Kendall/MIT", (0, 0))
    station(osm, "Central", (3000, 0))
    osm.node((100, 0), place="locality", name="Kendall Square")
    osm.node((3100, 0), place="square", name="Central Square")
    osm.node((9000, 0), place="square", name="Central Square")
    osm.route([stop(osm, (0, 0)), stop(osm, (3000, 0))], **RED)
    _, stations = built(osm, tmp_path)
    assert stations["Kendall/MIT"]["names"] == ["kendall mit", "kendall", "mit", "kendall square"]
    assert stations["Kendall/MIT"]["needs_word"] == []
    assert stations["Central"]["names"] == ["central", "central square"]
    assert stations["Central"]["needs_word"] == ["central square"]


def test_a_name_two_stations_share_belongs_to_neither(tmp_path):
    osm = Osm()
    station(osm, "Tufts/Alpha", (0, 0))
    station(osm, "Tufts/Beta", (3000, 0))
    osm.route([stop(osm, (0, 0)), stop(osm, (3000, 0))], **RED)
    _, stations = built(osm, tmp_path)
    assert stations["Tufts/Alpha"]["names"] == ["tufts alpha", "alpha"]
    assert stations["Tufts/Beta"]["names"] == ["tufts beta", "beta"]


def test_the_file_has_a_line_per_station_and_its_license(tmp_path):
    osm = Osm()
    station(osm, "Real", (0, 0))
    osm.route([stop(osm, (0, 0))], **RED)
    out = tmp_path / "stations.json"
    write_stations({"boston": build_stations(read_osm(osm.write(tmp_path), BOSTON))}, out)
    data = json.loads(out.read_text())
    assert "Open Database License" in data["sources"][0]
    assert data["cities"]["boston"]["stations"][0]["name"] == "Real"
    assert sum('"lat"' in line for line in out.read_text().splitlines()) == 1


def test_the_committed_file_has_the_stations_people_ask_for():
    boston = json.loads((CONFIG_DIR / "stations.json").read_text())["cities"]["boston"]
    by_name = {s["name"]: s for s in boston["stations"]}
    assert by_name["Park Street"]["lines"] == ["red", "green"]
    assert by_name["Kendall/MIT"]["lines"] == ["red"]
    assert {"red", "silver", "commuter-rail"} <= set(by_name["South Station"]["lines"])
    assert "commuter-rail" in by_name["Chelsea"]["lines"]
    assert by_name["Forest Hills"]["lines"] == ["orange", "commuter-rail"]
    assert by_name["Nubian Square"]["lines"] == ["silver"]
    assert by_name["Courthouse"]["lines"] == ["silver"]
    assert by_name["Roslindale Village"]["lines"] == ["commuter-rail"]
    assert "Harvard" in by_name and "Harvard Square" not in by_name
    assert "Green" not in by_name and "Green Street" in by_name
    assert all(s["lines"] and s["names"] for s in boston["stations"])
    assert {key for s in boston["stations"] for key in s["lines"]} == set(boston["lines"])
