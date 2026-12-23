"""The neighborhoods and towns the site has a page for (config/areas.json; decision F.32).

- Neighborhoods: the outlines OpenStreetMap maps as place=suburb whose places are mostly in
  the city itself. (Smaller things, place=neighbourhood, lie inside these.)
- Towns: the other town boundaries around the city, as place addresses use (decision C.10).
- Both need MIN_PLACES places in the live index. The file keeps only the outlines, simplified:
  which area a place is in is worked out from its position when a page is made
  (web/lib/site/areas.ts), so no table and no refresh depends on this file.
"""

from __future__ import annotations

import json
import math
from pathlib import Path

import osmium

from engine.gazetteer import FILE_NOTE, KM_PER_DEG_LAT, normalize
from engine.ingest.towns import inside_polygons
from engine.sources.base import City
from engine.sources.osm import outline_polygons

MIN_PLACES = 10
# How far a simplified outline may be from the mapped one: at 5 m, 1 of the 8,013 places read
# 2026-12-22 lands on the wrong side of a border; at 10 m, 5 do.
TOLERANCE_M = 5.0
WHOLE_SHARE = 0.99  # a town with less of its outline in the city's box is covered in part
OSM_NOTE = (
    "Outlines: OpenStreetMap place=suburb and town boundaries, simplified. "
    "Data from OpenStreetMap, (c) OpenStreetMap contributors "
    "(https://www.openstreetmap.org/copyright), available under the Open Database License "
    "1.0 (https://opendatacommons.org/licenses/odbl/1-0/)"
)

Point = list[float]  # [lon, lat]


def slug_for(name: str) -> str:
    return normalize(name).replace(" ", "-")


def _meters(origin: Point, point: Point) -> tuple[float, float]:
    """East and north of origin, on a flat projection good for a city."""
    k = KM_PER_DEG_LAT * 1000
    return (
        (point[0] - origin[0]) * k * math.cos(math.radians(origin[1])),
        (point[1] - origin[1]) * k,
    )


def _off_line(point: Point, a: Point, b: Point) -> float:
    """Meters from point to the segment between a and b."""
    ax, ay = _meters(point, a)
    bx, by = _meters(point, b)
    dx, dy = bx - ax, by - ay
    length = dx * dx + dy * dy
    t = 0.0 if length == 0 else max(0.0, min(1.0, -(ax * dx + ay * dy) / length))
    return math.hypot(ax + t * dx, ay + t * dy)


def simplify(ring: list[Point], meters: float) -> list[Point]:
    """The closed ring with fewer points (Douglas-Peucker): none dropped is farther than
    this from the new line."""
    if len(ring) < 5:
        return ring
    far = max(range(len(ring)), key=lambda i: math.hypot(*_meters(ring[0], ring[i])))
    keep = {0, far, len(ring) - 1}
    spans = [(0, far), (far, len(ring) - 1)]
    while spans:
        a, b = spans.pop()
        if b - a < 2:
            continue
        i = max(range(a + 1, b), key=lambda i: _off_line(ring[i], ring[a], ring[b]))
        if _off_line(ring[i], ring[a], ring[b]) > meters:
            keep.add(i)
            spans += [(a, i), (i, b)]
    return [ring[i] for i in sorted(keep)]


def suburbs(source: Path, city: City) -> list[dict]:
    """The named place=suburb outlines that reach into the city's box, as extract_towns
    gives towns: {name, osm, polygons}."""
    processor = (
        osmium.FileProcessor(str(source))
        .with_areas(osmium.filter.TagFilter(("place", "suburb")))
        .with_filter(osmium.filter.EntityFilter(osmium.osm.AREA))
    )
    found = []
    for area in processor:
        name = (area.tags.get("name") or "").strip()
        if area.tags.get("place") != "suburb" or not name:
            continue
        polygons = outline_polygons(area, city)
        if polygons:
            kind = "way" if area.from_way() else "relation"
            found.append({"name": name, "osm": f"{kind}/{area.orig_id()}", "polygons": polygons})
    return sorted(found, key=lambda s: (s["name"], s["osm"]))


def _clip(ring: list[Point], axis: int, edge: float, keep_below: bool) -> list[Point]:
    """The part of a ring on one side of a line (Sutherland-Hodgman)."""
    out: list[Point] = []
    for i, b in enumerate(ring):
        a = ring[i - 1]
        a_in = a[axis] <= edge if keep_below else a[axis] >= edge
        b_in = b[axis] <= edge if keep_below else b[axis] >= edge
        if a_in != b_in:
            t = (edge - a[axis]) / (b[axis] - a[axis])
            out.append([a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])])
        if b_in:
            out.append(b)
    return out


def _size(ring: list[Point]) -> float:
    pairs = zip(ring, ring[1:] + ring[:1], strict=True)
    return abs(sum(a[0] * b[1] - b[0] * a[1] for a, b in pairs)) / 2


def share_covered(polygons: list[dict], bbox: tuple[float, float, float, float]) -> float:
    """How much of an outline lies in the box, 0 to 1 (holes left out of account)."""
    whole = covered = 0.0
    for polygon in polygons:
        ring = polygon["outer"]
        whole += _size(ring)
        for axis, edge, keep_below in (
            (0, bbox[0], False),
            (1, bbox[1], False),
            (0, bbox[2], True),
            (1, bbox[3], True),
        ):
            ring = _clip(ring, axis, edge, keep_below)
        covered += _size(ring) if ring else 0.0
    return covered / whole if whole else 0.0


def _rounded(ring: list[Point]) -> list[Point]:
    return [[round(lon, 5), round(lat, 5)] for lon, lat in simplify(ring, TOLERANCE_M)]


def build_areas(
    hoods: list[dict], towns: list[dict], places: list[tuple[float, float]], city: City
) -> list[dict]:
    """The areas with a page, the ones with most places first. places holds each live
    place's (lat, lon)."""

    def within(outline: dict) -> list[tuple[float, float]]:
        corners = [point for p in outline["polygons"] for point in p["outer"]]
        west, east = min(c[0] for c in corners), max(c[0] for c in corners)
        south, north = min(c[1] for c in corners), max(c[1] for c in corners)
        near = [p for p in places if south <= p[0] <= north and west <= p[1] <= east]
        return [p for p in near if inside_polygons(outline["polygons"], *p)]

    own = set()
    for town in towns:
        if town["name"] == city.name:
            own |= set(within(town))
    found = []
    for kind, outlines in (("neighborhood", hoods), ("town", towns)):
        for outline in outlines:
            if kind == "town" and outline["name"] == city.name:
                continue  # its neighborhoods have the pages
            here = within(outline)
            if len(here) < MIN_PLACES:
                continue
            if kind == "neighborhood" and 2 * sum(p in own for p in here) < len(here):
                continue  # another town's
            area = {
                "slug": slug_for(outline["name"]),
                "name": outline["name"],
                "kind": kind,
                "partial": share_covered(outline["polygons"], city.bbox) < WHOLE_SHARE,
                "polygons": [
                    {"outer": _rounded(p["outer"]), "inner": [_rounded(r) for r in p["inner"]]}
                    for p in outline["polygons"]
                    if any(inside_polygons([p], *point) for point in here)
                ],
            }
            found.append((-len(here), area["slug"], area))
    slugs = [slug for _, slug, _ in found]
    twice = sorted({s for s in slugs if slugs.count(s) > 1})
    if twice:
        raise ValueError(f"two areas share a name: {', '.join(twice)}")
    return [area for _, _, area in sorted(found, key=lambda f: f[:2])]


def write_areas(cities: dict[str, list[dict]], path: Path) -> None:
    """One line per area, so a rebuild's changes can be read."""
    lines = [
        "{",
        f' "sources": {json.dumps([FILE_NOTE, OSM_NOTE], ensure_ascii=False)},',
        ' "cities": {',
    ]
    for i, (slug, areas) in enumerate(cities.items()):
        rows = [
            "   " + json.dumps(area, ensure_ascii=False, separators=(",", ":")) for area in areas
        ]
        end = "," if i < len(cities) - 1 else ""
        lines += [f"  {json.dumps(slug)}: [", ",\n".join(rows), f"  ]{end}"]
    path.write_text("\n".join([*lines, " }", "}"]) + "\n")
