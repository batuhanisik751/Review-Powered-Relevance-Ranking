"""The T's stations: where each is, the lines that stop there and the names people type
(config/stations.json; decision F.42).

Everything comes from the OpenStreetMap extract the index already uses. A station is a named
railway=station or halt of the MBTA, or a named bus station a Silver Line route stops at. Its
lines come from the MBTA's route relations: a stop counts for the station whose name it has,
else for the nearest one. A station no line stops at (a museum railway, a ferry landing) is
left out.
"""

from __future__ import annotations

import json
import re
from collections import Counter, defaultdict
from dataclasses import dataclass, field
from pathlib import Path

import osmium

from engine.gazetteer import (
    AREA_PLACES,
    AREA_SAME_KM,
    MIN_NAME_CHARS,
    km_between,
    normalize,
    outline_center,
    widened_bbox,
)
from engine.sources.base import City

# Past the area search covers, so that the station nearest a place at its edge is here too.
REACH_KM = 10.0
SAME_KM = 0.5  # one name this close is one station (its entrance hall and its platforms)
STOP_KM = 0.15  # a stop that doesn't name its station is the nearest one's, up to this far
MAX_ALT_WORDS = 4  # longer alternative names are formal ones nobody types
COMPASS = {"north", "south", "east", "west"}
# A station named after a street is one point on it: of the 496 places on a Washington Street
# in the 2026-12-10 snapshots, 7 are within 500 m of that station; of 146 on a Broadway, none.
STREET_WORDS = {"street", "avenue", "road", "broadway"}
# OpenStreetMap's name cut short; https://api-v3.mbta.com/stops has the whole one (2026-12-30).
NAME_FIXES = {"Green": "Green Street"}
RAIL_ROUTES = {"subway", "light_rail", "tram", "train"}
RAIL_STATIONS = ("station", "halt")
BUS_ROUTES = {"bus", "trolleybus"}
PLACES = AREA_PLACES | {"city", "town", "village"}  # what else a name may mean to someone
# In the order they are shown.
LINES = {
    "red": "Red Line",
    "orange": "Orange Line",
    "blue": "Blue Line",
    "green": "Green Line",
    "mattapan": "Mattapan Trolley",
    "silver": "Silver Line",
    "commuter-rail": "Commuter Rail",
}
OSM_NOTE = (
    "Stations and their lines: OpenStreetMap railway and bus stations and route relations. "
    "Data from OpenStreetMap, (c) OpenStreetMap contributors "
    "(https://www.openstreetmap.org/copyright), available under the Open Database License "
    "1.0 (https://opendatacommons.org/licenses/odbl/1-0/)"
)

Spot = tuple[float, float]  # (lat, lon)


@dataclass
class OsmStations:
    """What build_stations needs from an extract."""

    stations: list[dict] = field(default_factory=list)  # name, alt, rail, bus, spot
    stops: list[dict] = field(default_factory=list)  # name, line, spot
    places: list[tuple[str, str, Spot]] = field(default_factory=list)  # normalized name, kind
    colors: dict[str, Counter] = field(default_factory=lambda: defaultdict(Counter))


def clean_name(name: str) -> str:
    """ "Back Bay Station" -> "Back Bay", but "South Station" is the whole name."""
    name = NAME_FIXES.get(name, name)
    short = re.sub(r"\s+Station$", "", name)
    return name if short.lower() in COMPASS else short


def line_of(route: str, ref: str | None) -> str | None:
    """The line a route is part of, from its ref: "Green-B" -> "green"; None for the rest."""
    if route in BUS_ROUTES:
        return "silver" if re.fullmatch(r"SL[\dW]", ref or "") else None
    if route not in RAIL_ROUTES or not ref:
        return None
    if ref.startswith("CR-"):
        return "commuter-rail"
    key = ref.split("-")[0].lower()
    return key if key in LINES else None


def _commuter_rail(tags: osmium.osm.TagList) -> bool:
    """Whether a train stop or station is only for trains, by its own tags: the mapped routes
    of some lines list only a few of their stops."""
    return (
        tags.get("railway") in ("stop", *RAIL_STATIONS)
        and tags.get("train") == "yes"
        and "MBTA" in tags.get("network", "")
        and not {"subway", "light_rail", "station"} & {t.k for t in tags}
    )


def read_osm(source: Path, city: City) -> OsmStations:
    found = OsmStations()
    lines_at: dict[tuple[str, int], set[str]] = defaultdict(set)  # by the stop's type and id
    for rel in osmium.FileProcessor(str(source), osmium.osm.RELATION).with_filter(
        osmium.filter.KeyFilter("route")
    ):
        line = line_of(rel.tags["route"], rel.tags.get("ref"))
        if line is None or "MBTA" not in rel.tags.get("network", ""):
            continue
        if rel.tags.get("colour"):
            found.colors[line][rel.tags["colour"].upper()] += 1
        for m in rel.members:
            if m.type in "nw" and m.role.startswith(("stop", "platform")):
                lines_at[(m.type, m.ref)].add(line)

    min_lon, min_lat, max_lon, max_lat = widened_bbox(city, REACH_KM)
    keys = osmium.filter.KeyFilter("railway", "public_transport", "highway", "place")
    outlines = osmium.filter.KeyFilter("railway", "public_transport", "place")
    for obj in osmium.FileProcessor(str(source)).with_areas(outlines).with_filter(keys):
        if obj.is_node():
            spot = (obj.location.lat, obj.location.lon)
        elif obj.is_area():
            rings = [[(n.lat, n.lon) for n in ring] for ring in obj.outer_rings()]
            if not rings or not rings[0]:
                continue
            spot = outline_center(rings)[:2]
        elif obj.is_way() and ("w", obj.id) in lines_at:
            ends = [(n.lat, n.lon) for n in obj.nodes if n.location.valid()]
            if not ends:
                continue
            spot = (sum(p[0] for p in ends) / len(ends), sum(p[1] for p in ends) / len(ends))
        else:
            continue
        if not (min_lat <= spot[0] <= max_lat and min_lon <= spot[1] <= max_lon):
            continue
        tags = obj.tags
        name = (tags.get("name") or "").strip()
        if not obj.is_area():
            at_stop = lines_at.get(("n" if obj.is_node() else "w", obj.id), set())
            if obj.is_node() and _commuter_rail(tags):
                at_stop = at_stop | {"commuter-rail"}
            for line in at_stop:
                found.stops.append({"name": normalize(name), "line": line, "spot": spot})
        if obj.is_way() or not name:
            continue
        if "place" in tags:
            found.places.append((normalize(name), tags["place"], spot))
        mbta = re.search("MBTA|Massachusetts Bay", tags.get("network") or tags.get("operator", ""))
        rail = tags.get("railway") in RAIL_STATIONS and mbta is not None
        if rail or tags.get("public_transport") == "station":
            found.stations.append(
                {
                    "name": clean_name(name),
                    "alt": tags.get("alt_name"),
                    "rail": rail,
                    "bus": not rail and tags.get("bus") == "yes",
                    "spot": spot,
                }
            )
    return found


def _km(a: Spot, b: Spot) -> float:
    return km_between(*a, *b)


def _merge(records: list[dict]) -> list[dict]:
    """One station per name: its mapped points and outlines within SAME_KM, at their middle."""
    groups: list[list[dict]] = []
    for r in sorted(records, key=lambda r: not r["rail"]):  # rail first: it leads its group
        for group in groups:
            same = normalize(group[0]["name"]) == normalize(r["name"])
            if same and _km(group[0]["spot"], r["spot"]) <= SAME_KM:
                group.append(r)
                break
        else:
            groups.append([r])
    merged = []
    for group in groups:
        spots = [r["spot"] for r in group if r["rail"] == group[0]["rail"]]
        middle = (sum(s[0] for s in spots) / len(spots), sum(s[1] for s in spots) / len(spots))
        alts = [r["alt"] for r in group if r["alt"]]
        merged.append({**group[0], "spot": middle, "alts": alts, "lines": set()})
    return merged


def _station_of(stop: dict, stations: list[dict]) -> dict | None:
    """The station a stop belongs to: the one it is named after, else the nearest of its kind."""

    def nearest(options: list[dict], km: float) -> dict | None:
        near = [(d, i) for i, s in enumerate(options) if (d := _km(s["spot"], stop["spot"])) <= km]
        return options[min(near)[1]] if near else None

    words = f" {stop['name']} "
    named = nearest([s for s in stations if f" {normalize(s['name'])} " in words], SAME_KM)
    kind = "bus" if stop["line"] == "silver" else "rail"
    return named or nearest([s for s in stations if s[kind]], STOP_KM)


def _names(station: dict, places: list[tuple[str, str, Spot]]) -> list[str]:
    """What people may call it, normalized: the name, each side of a "/", short other names,
    and the square of that name beside it ("Kendall Square")."""
    parts = station["name"].split("/")
    alts = [a for a in station["alts"] if len(normalize(a).split()) <= MAX_ALT_WORDS]
    names = [normalize(n) for n in [station["name"], *(parts if len(parts) > 1 else []), *alts]]
    beside = {name for name, _, spot in places if _km(spot, station["spot"]) <= SAME_KM}
    names += [f"{n} square" for n in names if f"{n} square" in beside]
    return list(dict.fromkeys(n for n in names if len(n) >= MIN_NAME_CHARS))


def build_stations(osm: OsmStations) -> tuple[dict[str, dict], list[dict]]:
    """The lines ({key: name and color}) and the stations, by name. A station's needs_word
    lists its names that only mean it with "station" or "stop" after them: a street's, and
    one a town, neighborhood or square AREA_SAME_KM or more away has too."""
    stations = _merge(osm.stations)
    for stop in osm.stops:
        match = _station_of(stop, stations)
        if match:
            match["lines"].add(stop["line"])
    stations = sorted((s for s in stations if s["lines"]), key=lambda s: (s["name"], s["spot"]))
    shared = Counter(n for s in stations for n in _names(s, osm.places))
    rows = []
    for s in stations:
        names = [n for n in _names(s, osm.places) if shared[n] == 1]
        if not names:
            continue
        rows.append(
            {
                "name": s["name"],
                "lat": round(s["spot"][0], 6),
                "lon": round(s["spot"][1], 6),
                "lines": [key for key in LINES if key in s["lines"]],
                "names": names,
                "needs_word": [
                    n
                    for n in names
                    if n.split()[-1] in STREET_WORDS
                    or any(
                        name == n and kind in PLACES and _km(spot, s["spot"]) > AREA_SAME_KM
                        for name, kind, spot in osm.places
                    )
                ],
            }
        )
    used = {key for row in rows for key in row["lines"]}
    lines = {
        key: {"name": name, "color": osm.colors[key].most_common(1)[0][0]}
        for key, name in LINES.items()
        if key in used
    }
    return lines, rows


def write_stations(cities: dict[str, tuple[dict[str, dict], list[dict]]], path: Path) -> None:
    """One line per station, so a rebuild's changes can be read."""

    def line(value: object) -> str:
        return json.dumps(value, ensure_ascii=False, separators=(",", ":"))

    out = ["{", f' "sources": {json.dumps([OSM_NOTE], ensure_ascii=False)},', ' "cities": {']
    for i, (slug, (lines, stations)) in enumerate(cities.items()):
        rows = ",\n".join("    " + line(s) for s in stations)
        end = "," if i < len(cities) - 1 else ""
        out += [f"  {json.dumps(slug)}: {{", f'   "lines": {line(lines)},', '   "stations": [']
        out += [rows, "   ]", f"  }}{end}"]
    path.write_text("\n".join([*out, " }", "}"]) + "\n")
