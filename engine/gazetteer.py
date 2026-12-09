"""Place names for the query parser (config/gazetteer.json).

- Supported places: each city's aliases (config/cities.json) and its neighborhoods, taken
  from the Wikivoyage district article titles in the live snapshot ("Boston/Charlestown").
- Localities: the town names in the places' own addresses (Cambridge, Somerville, ...),
  which the widened city box covers.
- Outside places: Natural Earth's populated places (public domain), with their admin-1
  and country names, minus anything inside a supported city, any locality, and any name
  that is a word in local place names ("China", "Logan", "Paris" in restaurant names).
  The parser uses them only to answer "pizza in san francisco" with "we cover Boston".
"""

import json
import math
import re
import struct
import unicodedata
from collections.abc import Iterator
from pathlib import Path

from engine.sources.base import City

NE_BASE = "https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/10m_cultural/"
NE_FILES = ("ne_10m_populated_places_simple.dbf", "ne_10m_populated_places_simple.cpg")
NE_NOTE = (
    "Natural Earth 1:10m populated places (simple), version 5.1.2, public domain "
    "(https://www.naturalearthdata.com/about/terms-of-use/), from the Natural Earth "
    "vector repository (https://github.com/nvkelso/natural-earth-vector)"
)
NE_NAME_FIELDS = ("name", "nameascii", "adm1name", "adm0name")
MIN_NAME_CHARS = 3
MIN_LOCALITY_PLACES = 3  # a town name counts once this many places give it as their city
MIN_LOCAL_NAME_USES = 2  # an outside name in this many local place names is dropped
KM_PER_DEG_LAT = 111.32


def normalize(text: str) -> str:
    """Lowercase, accents removed, & -> and, apostrophes dropped, other punctuation
    -> space, spaces collapsed. web/lib/search/normalize.ts does the same."""
    text = unicodedata.normalize("NFKD", text.lower())
    text = "".join(c for c in text if not unicodedata.combining(c))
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


def neighborhoods(pages: list[dict], city: City) -> list[str]:
    """District names from Wikivoyage titles "<Page>/<District>" for this city.

    A combined district ("Back Bay-Beacon Hill") adds each part too, since that is
    what people type."""
    prefix = f"{city.wikivoyage_page}/"
    names = set()
    for page in pages:
        if page["title"].startswith(prefix):
            district = page["title"][len(prefix) :]
            names |= {normalize(district)} | {normalize(x) for x in re.split("[-–]", district)}
    return sorted(n for n in names if n)


def localities(local_places: list[tuple[str, str | None]], aliases: set[str]) -> list[str]:
    """Town names that at least MIN_LOCALITY_PLACES places give as their city."""
    counts: dict[str, int] = {}
    for _, town in local_places:
        name = normalize(town or "")
        if name:
            counts[name] = counts.get(name, 0) + 1
    return sorted(n for n, c in counts.items() if c >= MIN_LOCALITY_PLACES and n not in aliases)


def used_locally(names: set[str], local_places: list[tuple[str, str | None]]) -> set[str]:
    """The names that occur as whole words in at least MIN_LOCAL_NAME_USES place names."""
    texts = [f" {normalize(name)} " for name, _ in local_places]
    return {n for n in names if sum(f" {n} " in t for t in texts) >= MIN_LOCAL_NAME_USES}


def build_gazetteer(
    ne_rows: list[dict[str, str]],
    pages: list[dict],
    local_places: dict[str, list[tuple[str, str | None]]],
    cities: list[City],
    radius_km: float,
) -> dict:
    """local_places maps a city slug to (place name, address town) pairs from its data."""
    supported = {}
    taken: set[str] = set()
    for city in cities:
        aliases = sorted({normalize(a) for a in city.aliases} | {normalize(city.name)})
        hoods = [n for n in neighborhoods(pages, city) if n not in aliases]
        towns = [
            t for t in localities(local_places.get(city.slug, []), set(aliases)) if t not in hoods
        ]
        supported[city.slug] = {"aliases": aliases, "neighborhoods": hoods, "localities": towns}
        taken |= set(aliases) | set(hoods) | set(towns)
    boxes = [widened_bbox(c, radius_km) for c in cities]
    outside: set[str] = set()
    inside: set[str] = set()
    for row in ne_rows:
        lat, lon = float(row["latitude"]), float(row["longitude"])
        names = {normalize(row.get(f, "")) for f in NE_NAME_FIELDS}
        if any(b[0] <= lon <= b[2] and b[1] <= lat <= b[3] for b in boxes):
            # Its state and country contain a supported city too ("pizza in massachusetts").
            inside |= names
            continue
        outside |= names
    outside -= taken | inside
    outside -= used_locally(outside, [p for ps in local_places.values() for p in ps])
    return {
        "sources": [
            NE_NOTE,
            "Neighborhoods: Wikivoyage district article titles, CC BY-SA 4.0 "
            "(https://en.wikivoyage.org/wiki/Wikivoyage:Copyleft)",
            "Localities: the address towns of the indexed places (Overture, OpenStreetMap)",
        ],
        "cities": supported,
        "outside": sorted(n for n in outside if len(n) >= MIN_NAME_CHARS),
    }


def write_gazetteer(data: dict, path: Path) -> None:
    path.write_text(json.dumps(data, ensure_ascii=False, indent=1) + "\n")
