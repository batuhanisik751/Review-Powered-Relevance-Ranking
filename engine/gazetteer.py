"""Place names for the query parser (config/gazetteer.json).

- Supported places: each city's aliases (config/cities.json) and its neighborhoods, taken
  from the Wikivoyage district article titles in the live snapshot ("Boston/Charlestown").
- Areas: named OpenStreetMap neighborhoods and squares (place=neighbourhood, suburb,
  quarter, square) in the widened city box, with a center and, for outlines, a radius.
  A query naming one searches around it (decision 3.10). A Wikivoyage district whose
  whole name is an area lends it to its parts ("Fenway-Kenmore" -> "fenway").
- Localities: the town names in the places' own addresses (Cambridge, Somerville, ...),
  which the widened city box covers.
- Outside places: Natural Earth's populated places (public domain), with their admin-1
  and country names, minus anything inside a supported city, any locality, and any name
  that is a word in local place names or addresses ("China", "Logan" in restaurant names;
  "Hanover", "Arlington", "Tyler" as Boston streets).
  The parser uses them only to answer "pizza in san francisco" with "we cover Boston".
"""

import hashlib
import json
import math
import re
import struct
import unicodedata
from collections import defaultdict
from collections.abc import Callable, Iterator
from pathlib import Path

from engine.config import ConfigError
from engine.sources.base import City

NE_BASE = "https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/10m_cultural/"
NE_FILES = ("ne_10m_populated_places_simple.dbf", "ne_10m_populated_places_simple.cpg")
# The 5.1.2 files read 2026-12-08: the build stops if the repository's copies change.
NE_SHA256 = {
    "ne_10m_populated_places_simple.dbf": (
        "db147a148f529ce783d2b839f1f81e71d501a11e63c2d01af128314cd6527654"
    ),
    "ne_10m_populated_places_simple.cpg": (
        "3ad3031f5503a4404af825262ee8232cc04d4ea6683d42c5dd0a2f2a27ac9824"
    ),
}
NE_NOTE = (
    "Natural Earth 1:10m populated places (simple), version 5.1.2, public domain "
    "(https://www.naturalearthdata.com/about/terms-of-use/), from the Natural Earth "
    "vector repository (https://github.com/nvkelso/natural-earth-vector)"
)
NE_NAME_FIELDS = ("name", "nameascii", "adm1name", "adm0name")
MIN_NAME_CHARS = 3
MIN_LOCALITY_PLACES = 3  # a town name counts once this many places give it as their city
MIN_LOCAL_NAME_USES = 2  # an outside name in this many local places' names or addresses is dropped
# ...unless it names a city this big (Natural Earth pop_max): then it stays, but only for
# "in <name>" ("pizza in new york" is the city; "coffee near washington" may be the street).
BIG_CITY_POP = 1_000_000
BIG_CITY_NAME_FIELDS = ("name", "nameascii")
KM_PER_DEG_LAT = 111.32
EARTH_RADIUS_KM = 6371.0088  # mean Earth radius (IUGG), as engine/ingest/merge.py
AREA_PLACES = frozenset({"neighbourhood", "suburb", "quarter", "square"})
AREA_SAME_KM = 1.5  # one name's features this close are one area; farther, it's ambiguous
AREA_MAX_RADIUS_KM = 4.0
FILE_NOTE = (
    "This file combines the sources below, each under its own license; the repository's "
    "MIT license does not cover them."
)
OSM_AREAS_NOTE = (
    "Areas: OpenStreetMap place=neighbourhood/suburb/quarter/square points and outlines. "
    "Data from OpenStreetMap, (c) OpenStreetMap contributors "
    "(https://www.openstreetmap.org/copyright), available under the Open Database License "
    "1.0 (https://opendatacommons.org/licenses/odbl/1-0/)"
)


def fetch_pinned(
    url: str, dest: Path, sha256: str, download: Callable[[str, Path], object]
) -> None:
    """Make dest the file at url with this sha256. A cached copy that already matches is
    kept without any request; anything downloaded must match too."""
    if dest.exists() and hashlib.sha256(dest.read_bytes()).hexdigest() == sha256:
        return
    download(url, dest)
    got = hashlib.sha256(dest.read_bytes()).hexdigest()
    if got != sha256:
        raise ConfigError(
            f"{dest.name} changed upstream (sha256 {got}); check it, then update "
            "NE_SHA256 in engine/gazetteer.py and docs/DATA_SOURCES.md section 8"
        )


def normalize(text: str) -> str:
    """Lowercase, accents removed, & -> and, apostrophes dropped, other punctuation
    -> space, spaces collapsed. web/lib/search/normalize.ts does the same."""
    text = unicodedata.normalize("NFKD", text.lower())
    text = "".join(c for c in text if not unicodedata.category(c).startswith("M"))
    text = text.replace("&", " and ")
    text = re.sub("['`‘’ʼ]", "", text)
    text = re.sub(r"[^\w\s]|_", " ", text)
    return " ".join(text.split())


def read_dbf(path: Path) -> Iterator[dict[str, str]]:
    """Records of a dBASE III table (the attribute half of a shapefile), as stripped text.

    Layout: a 32-byte header (record count at bytes 4-8, header and record lengths at
    8-10 and 10-12, little-endian), 32-byte field descriptors up to a 0x0D byte, then
    fixed-width records that each start with a deletion flag ('*' = deleted).
    """
    cpg = path.with_suffix(".cpg")
    encoding = cpg.read_text().strip() if cpg.exists() else "utf-8"
    with path.open("rb") as f:
        header = f.read(32)
        count, header_len, record_len = struct.unpack("<IHH", header[4:12])
        fields = []
        while True:
            desc = f.read(32)
            if not desc or desc[0] == 0x0D:
                break
            name = desc[:11].split(b"\0", 1)[0].decode("ascii").lower()
            fields.append((name, desc[16]))
        if sum(size for _, size in fields) + 1 != record_len:
            raise ValueError(f"{path.name}: field sizes don't add up to the record length")
        f.seek(header_len)
        for _ in range(count):
            record = f.read(record_len)
            if len(record) < record_len:
                raise ValueError(f"{path.name}: file ends before record {count}")
            if record[:1] == b"*":
                continue
            row, pos = {}, 1
            for name, size in fields:
                row[name] = record[pos : pos + size].decode(encoding, errors="replace").strip()
                pos += size
            yield row


def widened_bbox(city: City, km: float) -> tuple[float, float, float, float]:
    """(min_lon, min_lat, max_lon, max_lat) grown by km on every side."""
    min_lon, min_lat, max_lon, max_lat = city.bbox
    dlat = km / KM_PER_DEG_LAT
    dlon = km / (KM_PER_DEG_LAT * math.cos(math.radians((min_lat + max_lat) / 2)))
    return (min_lon - dlon, min_lat - dlat, max_lon + dlon, max_lat + dlat)


def km_between(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    lat1, lon1, lat2, lon2 = map(math.radians, (lat1, lon1, lat2, lon2))
    h = (
        math.sin((lat2 - lat1) / 2) ** 2
        + math.cos(lat1) * math.cos(lat2) * math.sin((lon2 - lon1) / 2) ** 2
    )
    return 2 * EARTH_RADIUS_KM * math.asin(math.sqrt(min(1.0, h)))


def outline_center(rings: list[list[tuple[float, float]]]) -> tuple[float, float, float]:
    """(lat, lon, radius km) of outer rings of (lat, lon) points: the area-weighted centroid
    on a local flat projection, and the radius of a circle with the same area (the
    farthest corner would over-cover long shapes). With no area, the corners' mean and
    the farthest corner."""
    lat0, lon0 = rings[0][0]
    k = math.cos(math.radians(lat0))
    total = cx = cy = 0.0
    for ring in rings:
        pts = [((lon - lon0) * k, lat - lat0) for lat, lon in ring]
        for (x1, y1), (x2, y2) in zip(pts, pts[1:] + pts[:1], strict=True):
            cross = x1 * y2 - x2 * y1
            total += cross
            cx += (x1 + x2) * cross
            cy += (y1 + y2) * cross
    if abs(total) < 1e-14:  # no area (a line or a point)
        corners = [p for ring in rings for p in ring]
        lat = sum(p[0] for p in corners) / len(corners)
        lon = sum(p[1] for p in corners) / len(corners)
        return lat, lon, max(km_between(lat, lon, a, b) for a, b in corners)
    lat = lat0 + cy / (3 * total)
    lon = lon0 + cx / (3 * total) / k
    area_km2 = abs(total) / 2 * KM_PER_DEG_LAT**2
    return lat, lon, math.sqrt(area_km2 / math.pi)


def area_features(source: Path, box: tuple[float, float, float, float]) -> list[dict]:
    """Named neighborhoods and squares from an OSM file whose center is inside box:
    {name, lat, lon, radius_km}, radius_km None for a point."""
    import osmium

    min_lon, min_lat, max_lon, max_lat = box
    found = []
    processor = osmium.FileProcessor(str(source)).with_areas()
    for obj in processor.with_filter(osmium.filter.KeyFilter("place")):
        name = (obj.tags.get("name") or "").strip()
        if obj.tags.get("place") not in AREA_PLACES or not name:
            continue
        if obj.is_node():
            lat, lon, radius = obj.location.lat, obj.location.lon, None
        elif obj.is_area():
            rings = [[(n.lat, n.lon) for n in ring] for ring in obj.outer_rings()]
            if not rings or not rings[0]:
                continue
            lat, lon, radius = outline_center(rings)
            radius = round(min(radius, AREA_MAX_RADIUS_KM), 2)
        else:
            continue  # a way or relation: with_areas also yields its outline as an area
        if min_lon <= lon <= max_lon and min_lat <= lat <= max_lat:
            found.append(
                {"name": name, "lat": round(lat, 6), "lon": round(lon, 6), "radius_km": radius}
            )
    return found


def merge_areas(features: list[dict]) -> tuple[dict[str, dict], list[str]]:
    """One area per normalized name. Two features are the same place when within
    AREA_SAME_KM or one lies inside the other's radius; a name used for different places
    is ambiguous and left out. An outline beats a point (the largest outline wins)."""
    groups: dict[str, list[dict]] = defaultdict(list)
    for f in features:
        name = normalize(f["name"])
        if len(name) >= MIN_NAME_CHARS:
            groups[name].append(f)
    areas, ambiguous = {}, []
    for name, group in sorted(groups.items()):
        if any(
            km_between(a["lat"], a["lon"], b["lat"], b["lon"])
            > max(AREA_SAME_KM, a["radius_km"] or 0.0, b["radius_km"] or 0.0)
            for a in group
            for b in group
        ):
            ambiguous.append(name)
            continue
        best = max(group, key=lambda f: f["radius_km"] or 0.0)
        areas[name] = {k: best[k] for k in ("lat", "lon", "radius_km")}
    return areas, ambiguous


def districts(pages: list[dict], city: City) -> dict[str, list[str]]:
    """Wikivoyage districts "<Page>/<District>" for this city: the whole name, and its
    parts when it combines several ("Back Bay-Beacon Hill")."""
    prefix = f"{city.wikivoyage_page}/"
    found = {}
    for page in pages:
        if page["title"].startswith(prefix):
            district = page["title"][len(prefix) :]
            parts = [normalize(x) for x in re.split("[-–]", district)]
            found[normalize(district)] = [p for p in parts if p] if len(parts) > 1 else []
    return found


def neighborhoods(pages: list[dict], city: City) -> list[str]:
    """District names from the Wikivoyage titles, with the parts of combined ones, since
    that is what people type."""
    names = set()
    for whole, parts in districts(pages, city).items():
        names |= {whole, *parts}
    return sorted(n for n in names if n)


def localities(local_places: list[tuple], aliases: set[str]) -> list[str]:
    """Town names that at least MIN_LOCALITY_PLACES places give as their city."""
    counts: dict[str, int] = {}
    for _, town, *_ in local_places:
        name = normalize(town or "")
        if name:
            counts[name] = counts.get(name, 0) + 1
    return sorted(n for n, c in counts.items() if c >= MIN_LOCALITY_PLACES and n not in aliases)


def used_locally(names: set[str], local_places: list[tuple]) -> set[str]:
    """The names that occur as whole words in at least MIN_LOCAL_NAME_USES places' names or
    addresses. local_places holds (name, town) or (name, town, address); "|" keeps a match
    from running across the name and the address."""
    texts = [
        " " + " | ".join(normalize(x) for x in (p[0], *p[2:]) if x) + " " for p in local_places
    ]
    return {n for n in names if sum(f" {n} " in t for t in texts) >= MIN_LOCAL_NAME_USES}


def build_gazetteer(
    ne_rows: list[dict[str, str]],
    pages: list[dict],
    local_places: dict[str, list[tuple]],
    cities: list[City],
    radius_km: float,
    features: dict[str, list[dict]] | None = None,
) -> dict:
    """local_places maps a city slug to (place name, address town, address) from its data;
    features maps it to its area_features."""
    supported = {}
    taken: set[str] = set()
    for city in cities:
        aliases = sorted({normalize(a) for a in city.aliases} | {normalize(city.name)})
        areas, ambiguous = merge_areas((features or {}).get(city.slug, []))
        for alias in aliases:
            areas.pop(alias, None)
        for whole, parts in districts(pages, city).items():
            if whole in areas:
                for part in parts:
                    if part not in aliases and part not in ambiguous:
                        areas.setdefault(part, areas[whole])
        hoods = [n for n in neighborhoods(pages, city) if n not in aliases and n not in areas]
        towns = [
            t
            for t in localities(local_places.get(city.slug, []), set(aliases))
            if t not in hoods and t not in areas
        ]
        supported[city.slug] = {
            "aliases": aliases,
            "areas": [{"name": n, **areas[n]} for n in sorted(areas)],
            "neighborhoods": hoods,
            "localities": towns,
        }
        taken |= set(aliases) | set(areas) | set(ambiguous) | set(hoods) | set(towns)
    boxes = [widened_bbox(c, radius_km) for c in cities]
    outside: set[str] = set()
    inside: set[str] = set()
    big: set[str] = set()
    for row in ne_rows:
        lat, lon = float(row["latitude"]), float(row["longitude"])
        names = {normalize(row.get(f, "")) for f in NE_NAME_FIELDS}
        if any(b[0] <= lon <= b[2] and b[1] <= lat <= b[3] for b in boxes):
            # Its state and country contain a supported city too ("pizza in massachusetts").
            inside |= names
            continue
        outside |= names
        if float(row.get("pop_max") or 0) >= BIG_CITY_POP:
            big |= {normalize(row.get(f, "")) for f in BIG_CITY_NAME_FIELDS}
    outside -= taken | inside
    local_uses = used_locally(outside, [p for ps in local_places.values() for p in ps])
    outside -= local_uses
    after_in = local_uses & big
    return {
        "sources": [
            FILE_NOTE,
            NE_NOTE,
            OSM_AREAS_NOTE,
            "Neighborhoods: Wikivoyage district article titles, CC BY-SA 4.0 "
            "(https://en.wikivoyage.org/wiki/Wikivoyage:Copyleft)",
            "Localities: the town names in the indexed places' addresses, from Overture Maps "
            "(CDLA-Permissive-2.0 or Apache-2.0 by upstream source, "
            "https://docs.overturemaps.org/attribution/) and OpenStreetMap (ODbL 1.0, as above)",
        ],
        "cities": supported,
        "outside": sorted(n for n in outside if len(n) >= MIN_NAME_CHARS),
        "outside_after_in": sorted(n for n in after_in if len(n) >= MIN_NAME_CHARS),
    }


def write_gazetteer(data: dict, path: Path) -> None:
    text = json.dumps(data, ensure_ascii=False, indent=1)
    # One line per area ({"name": ..., "lat": ...}), so the file stays short.
    text = re.sub(
        r'\{\n\s+("name": [^{}]*?)\n\s+\}',
        lambda m: "{" + re.sub(r",\n\s+", ", ", m.group(1)) + "}",
        text,
    )
    path.write_text(text + "\n")
