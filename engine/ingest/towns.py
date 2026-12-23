"""Which town a point lies in, from the OSM town boundaries an OSM snapshot keeps
(towns.json; engine/sources/osm.py extract_towns). Decision C.10."""

from __future__ import annotations

import json
from dataclasses import dataclass
from pathlib import Path

from engine.sources.osm import TOWNS_FILE

Ring = list[tuple[float, float]]  # (lon, lat)


@dataclass(frozen=True)
class Town:
    name: str
    bbox: tuple[float, float, float, float]  # min_lon, min_lat, max_lon, max_lat
    polygons: list[tuple[Ring, list[Ring]]]  # (outer ring, its holes)


def load_towns(snapshot: Path) -> list[Town]:
    """The towns an OSM snapshot folder holds; none when it has no towns file."""
    path = snapshot / TOWNS_FILE
    if not path.exists():
        return []
    towns = []
    for entry in json.loads(path.read_text()):
        polygons = [
            (
                [tuple(p) for p in poly["outer"]],
                [[tuple(p) for p in ring] for ring in poly["inner"]],
            )
            for poly in entry["polygons"]
        ]
        lons = [p[0] for outer, _ in polygons for p in outer]
        lats = [p[1] for outer, _ in polygons for p in outer]
        towns.append(Town(entry["name"], (min(lons), min(lats), max(lons), max(lats)), polygons))
    return towns


def _inside(ring: Ring, lon: float, lat: float) -> bool:
    """Ray casting; a ring that isn't closed is closed here."""
    inside = False
    for i in range(len(ring)):
        x1, y1 = ring[i - 1]
        x2, y2 = ring[i]
        if (y1 > lat) != (y2 > lat) and lon < x1 + (lat - y1) * (x2 - x1) / (y2 - y1):
            inside = not inside
    return inside


def inside_polygons(polygons: list[dict], lat: float, lon: float) -> bool:
    """Whether the point lies in one of an outline's polygons ({outer, inner}) and not in a
    hole of it."""
    return any(
        _inside(p["outer"], lon, lat) and not any(_inside(h, lon, lat) for h in p["inner"])
        for p in polygons
    )


def town_at(towns: list[Town], lat: float, lon: float) -> str | None:
    """The name of the town the point lies in, or None."""
    for town in towns:
        min_lon, min_lat, max_lon, max_lat = town.bbox
        if not (min_lon <= lon <= max_lon and min_lat <= lat <= max_lat):
            continue
        for outer, holes in town.polygons:
            if _inside(outer, lon, lat) and not any(_inside(h, lon, lat) for h in holes):
                return town.name
    return None
