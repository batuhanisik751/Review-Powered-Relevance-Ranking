"""OpenStreetMap: food and drink places and their tags (docs/DATA_SOURCES.md section 2)."""

from __future__ import annotations

import json
from collections import Counter
from collections.abc import Iterator
from datetime import UTC, date, datetime
from pathlib import Path

import osmium

from engine.config import ConfigError, load_json_config
from engine.sources.base import City, RawPlace, RawText, fix_mojibake, in_bbox
from engine.sources.http import download

PLACES_FILE = "places.jsonl"
TOWNS_FILE = "towns.json"
EXTRA_TAGS = ("opening_hours", "brand", "brand:wikidata")


def place_rules() -> dict:
    return load_json_config("attributes")


def is_food_or_drink(tags: dict[str, str], rules: dict) -> bool:
    kinds = rules["osm_places"]
    return (
        tags.get("amenity") in kinds["amenity"]["values"]
        or tags.get("shop") in kinds["shop"]["values"]
    )


def extract(source: Path, city: City) -> Iterator[dict]:
    """Yield the food and drink nodes and ways inside the city's bbox.

    A way is placed at the mean of its distinct node locations, close enough to
    the centroid for a building outline. Relations are not read (14 in Boston,
    decision 2.10).
    """
    rules = place_rules()
    processor = (
        osmium.FileProcessor(str(source), osmium.osm.NODE | osmium.osm.WAY)
        .with_locations()
        .with_filter(osmium.filter.KeyFilter("amenity", "shop"))
    )
    for obj in processor:
        tags = dict(obj.tags)
        if not is_food_or_drink(tags, rules):
            continue
        if obj.is_node():
            kind, lon, lat = "node", obj.location.lon, obj.location.lat
        else:
            points = {(n.lon, n.lat) for n in obj.nodes if n.location.valid()}
            if not points:
                continue
            kind = "way"
            lon = sum(p[0] for p in points) / len(points)
            lat = sum(p[1] for p in points) / len(points)
        if not in_bbox(city, lat, lon):
            continue
        yield {"type": kind, "id": obj.id, "lat": round(lat, 7), "lon": round(lon, 7), "tags": tags}


def outline_polygons(area: osmium.osm.Area, city: City) -> list[dict]:
    """An area's polygons, each an outer ring and its holes as [lon, lat] points, or none
    when its box doesn't overlap the city's."""
    polygons = [
        {
            "outer": [[round(n.lon, 7), round(n.lat, 7)] for n in outer],
            "inner": [
                [[round(n.lon, 7), round(n.lat, 7)] for n in inner]
                for inner in area.inner_rings(outer)
            ],
        }
        for outer in area.outer_rings()
    ]
    points = [pt for poly in polygons for pt in poly["outer"]]
    if not points:
        return []
    min_lon, min_lat, max_lon, max_lat = city.bbox
    lons, lats = [pt[0] for pt in points], [pt[1] for pt in points]
    if max(lons) < min_lon or min(lons) > max_lon or max(lats) < min_lat or min(lats) > max_lat:
        return []
    return polygons


def extract_towns(source: Path, city: City) -> list[dict]:
    """The named town boundaries (boundary=administrative at the city's town_admin_level)
    that overlap the city's bbox, each as its name, OSM object and polygons ([lon, lat]
    rings). A place a source gives no town gets the one it lies in (decision C.10).
    """
    if not city.town_admin_level:
        return []
    processor = (
        osmium.FileProcessor(str(source))
        .with_areas(osmium.filter.TagFilter(("boundary", "administrative")))
        .with_filter(osmium.filter.EntityFilter(osmium.osm.AREA))
    )
    towns = []
    for area in processor:
        name = (area.tags.get("name") or "").strip()
        if area.tags.get("admin_level") != city.town_admin_level or not name:
            continue
        polygons = outline_polygons(area, city)
        if polygons:
            kind = "way" if area.from_way() else "relation"
            towns.append({"name": name, "osm": f"{kind}/{area.orig_id()}", "polygons": polygons})
    return sorted(towns, key=lambda t: (t["name"], t["osm"]))


def write_towns(source: Path, city: City, out_dir: Path) -> int:
    """Write the towns around the city (extract_towns) to out_dir; returns how many."""
    towns = extract_towns(source, city)
    (out_dir / TOWNS_FILE).write_text(json.dumps(towns, ensure_ascii=False) + "\n")
    return len(towns)


def snapshot(
    source: Path, city: City, out_dir: Path, *, data_as_of: datetime, url: str | None
) -> Path:
    """Write the city's food and drink objects, and the towns around it, from an OSM file
    to out_dir."""
    out_dir.mkdir(parents=True, exist_ok=True)
    count = 0
    with (out_dir / PLACES_FILE).open("w") as out:
        for record in extract(source, city):
            out.write(json.dumps(record, ensure_ascii=False, sort_keys=True) + "\n")
            count += 1
    towns = write_towns(source, city, out_dir)
    manifest = {
        "source": "osm",
        "city": city.slug,
        "url": url,
        "data_as_of": data_as_of.isoformat(timespec="seconds"),
        "objects": count,
        "towns": towns,
        "fetched_at": datetime.now(UTC).isoformat(timespec="seconds"),
    }
    (out_dir / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n")
    return out_dir


def _split(value: str) -> list[str]:
    return [part.strip() for part in value.split(";") if part.strip()]


class OsmAdapter:
    id = "osm"

    def __init__(self, cache_dir: Path) -> None:
        self.cache_dir = cache_dir
        self.skipped: Counter[str] = Counter()
        self.ignored_values: Counter[str] = Counter()

    def fetch(self, city: City, out_dir: Path) -> Path:
        if not city.osm_extract:
            raise ConfigError(f"no osm_extract for {city.slug!r} in config/cities.json")
        extract_file = self.cache_dir / "osm" / city.osm_extract.rsplit("/", 1)[-1]
        as_of = download(city.osm_extract, extract_file)
        return snapshot(extract_file, city, out_dir, data_as_of=as_of, url=city.osm_extract)

    def attributes(self, tags: dict[str, str], specs: list[dict]) -> dict[str, str | bool]:
        found: dict[str, str | bool] = {}
        for spec in specs:
            raw = tags.get(spec["osm_tag"])
            if raw is None:
                continue
            mapped = [spec["values"][part] for part in _split(raw) if part in spec["values"]]
            if not mapped:
                self.ignored_values[f"{spec['osm_tag']}={raw}"] += 1
                continue
            found[spec["key"]] = True if True in mapped else mapped[0]
        return found

    def places(self, raw: Path) -> Iterator[RawPlace]:
        manifest = json.loads((raw / "manifest.json").read_text())
        as_of = date.fromisoformat(manifest["data_as_of"][:10])
        specs = place_rules()["attributes"]
        with (raw / PLACES_FILE).open() as lines:
            for line in lines:
                record = json.loads(line)
                tags = record["tags"]
                name = fix_mojibake((tags.get("name") or "").strip())
                if not name:
                    self.skipped["no_name"] += 1
                    continue
                kinds = [tags.get("amenity"), tags.get("shop")]
                cuisine = [c.lower() for c in _split(tags.get("cuisine", ""))]
                street = " ".join(
                    p for p in (tags.get("addr:housenumber"), tags.get("addr:street")) if p
                )
                address = ", ".join(p for p in (street, tags.get("addr:city")) if p)
                yield RawPlace(
                    source_id=self.id,
                    source_place_id=f"{record['type']}/{record['id']}",
                    name=name,
                    lat=record["lat"],
                    lon=record["lon"],
                    data_as_of=as_of,
                    categories=list(dict.fromkeys(c for c in [*kinds, *cuisine] if c)),
                    address=address or None,
                    city=tags.get("addr:city"),
                    attributes=self.attributes(tags, specs),
                    website=tags.get("website") or tags.get("contact:website"),
                    phone=tags.get("phone") or tags.get("contact:phone"),
                    extra={key: tags[key] for key in EXTRA_TAGS if key in tags},
                )

    def texts(self, raw: Path) -> Iterator[RawText]:
        return iter(())
