"""Overture Maps Places: business listings (docs/DATA_SOURCES.md section 1)."""

from __future__ import annotations

import json
import re
import urllib.request
from collections import Counter
from collections.abc import Iterator
from datetime import UTC, date, datetime
from pathlib import Path
from typing import Any

import duckdb

from engine.sources.base import City, RawPlace, RawText, fix_mojibake, is_latin, load_city
from engine.sources.http import urlopen_retrying, user_agent

STAC_CATALOG = "https://stac.overturemaps.org/catalog.json"
# Overture's confidence is about existence and isn't calibrated across providers
# (DATA_SOURCES.md section 1). 0.5 drops the least certain ~6% of Boston's rows
# (2026-11-18.0 release); see DECISIONS.md 2.8.
MIN_CONFIDENCE = 0.5
# Overture's own entries in a row's `sources`; the others name the providers that list it.
OVERTURE_DATASETS = frozenset({"Overture", "Overture-signals"})
PLACES_GLOB = "s3://overturemaps-us-west-2/release/{release}/theme=places/type=place/*"
COLUMNS = (
    "id, names, basic_category, taxonomy, confidence, operating_status, "
    "addresses, websites, phones, brand, sources, "
    "(bbox.xmin + bbox.xmax) / 2 AS lon, (bbox.ymin + bbox.ymax) / 2 AS lat"
)


def latest_release() -> str:
    request = urllib.request.Request(STAC_CATALOG, headers={"User-Agent": user_agent()})
    with urlopen_retrying(request, timeout=30) as response:
        return json.load(response)["latest"]


def fetch_query(city: City, release: str) -> str:
    min_lon, min_lat, max_lon, max_lat = city.bbox
    return (
        f"SELECT {COLUMNS} "
        f"FROM read_parquet('{PLACES_GLOB.format(release=release)}', hive_partitioning = 1) "
        f"WHERE bbox.xmin >= {min_lon} AND bbox.xmax <= {max_lon} "
        f"AND bbox.ymin >= {min_lat} AND bbox.ymax <= {max_lat} "
        "AND taxonomy.hierarchy[1] = 'food_and_drink'"
    )


def release_date(release: str) -> date:
    """'2026-11-18.0' -> date(2026, 11, 18)."""
    return date.fromisoformat(release.split(".")[0])


def unconfirmed(row: dict[str, Any]) -> bool:
    """Whether Foursquare is the only provider listing the place and Overture gives it no
    operating_status, so nothing says it's still there. The 2026-12-16.0 release added
    about 2,300 such places in Boston (DECISIONS.md F.38)."""
    providers = {s["dataset"] for s in row["sources"] or []} - OVERTURE_DATASETS
    return row["operating_status"] is None and providers == {"Foursquare"}


def _first(items):
    return items[0] if items else None


# How the freeform text writes the country after an address (seen in the 2026-11-18.0 release).
COUNTRY_WORDS = frozenset({"us", "usa", "united states"})
ZIP = re.compile(r"#?\d{5}(?:-\d{4})?")


def clean_address(
    freeform: str | None, locality: str | None, postcode: str | None, state_words: tuple[str, ...]
) -> tuple[str | None, str | None]:
    """The address line ("street, town") and the town of an Overture address.

    The freeform text is sometimes the whole postal address ("97 Charles Street, Boston, MA,
    02114"), and the locality may repeat its town or be written in another script ("Бостон").
    So the country, state, ZIP and town come off the end of the freeform text, and the town
    is the locality when it's in Latin letters, else the one the freeform text names.
    """
    town = locality.strip() if locality and locality.strip() and is_latin(locality) else None
    names = "|".join(re.escape(w) for w in sorted(state_words, key=len, reverse=True))
    state_end = re.compile(rf"(?:^|\s)(?:{names})(?:\s+#?\d{{4,5}}(?:-\d{{4}})?)?$", re.I)
    text = (freeform or "").strip()
    if postcode:
        text = re.sub(rf"\s*#{re.escape(postcode)}$", "", text)  # "150 Huntington Ave #02115"
    parts = [p.strip() for p in text.split(",") if p.strip()]
    named = None  # the town the freeform text names
    tail = False  # whether a country, state or ZIP came off the end

    def is_town(part: str) -> bool:
        if any(c.isdigit() for c in part):
            return False
        known = named or town
        return part.lower() == known.lower() if known else tail

    while parts:
        part = parts[-1]
        if part.lower() in COUNTRY_WORDS or ZIP.fullmatch(part):
            tail = True
        elif m := state_end.search(part):
            rest = part[: m.start()].strip()  # "Cambridge" in "Cambridge MA 02141"
            tail = True
            if rest:
                if not is_town(rest):
                    break
                named = named or rest
        elif is_town(part):
            named = named or part
        else:
            break
        parts.pop()
    city = town or named
    line = ", ".join([*parts, city] if city else parts)
    return line or None, city


class OvertureAdapter:
    id = "overture"

    def __init__(self) -> None:
        self.skipped: Counter[str] = Counter()

    def fetch(self, city: City, out_dir: Path) -> Path:
        release = latest_release()
        query = fetch_query(city, release)
        out_dir.mkdir(parents=True, exist_ok=True)
        con = duckdb.connect()
        con.execute("SET s3_region = 'us-west-2'")
        target = out_dir / "places.parquet"
        con.sql(query).write_parquet(str(target))
        rows = con.execute("SELECT count(*) FROM read_parquet(?)", [str(target)]).fetchone()[0]
        manifest = {
            "source": self.id,
            "city": city.slug,
            "release": release,
            "query": query,
            "rows": rows,
            "fetched_at": datetime.now(UTC).isoformat(timespec="seconds"),
        }
        (out_dir / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n")
        return out_dir

    def places(self, raw: Path) -> Iterator[RawPlace]:
        manifest = json.loads((raw / "manifest.json").read_text())
        as_of = release_date(manifest["release"])
        state_words = load_city(manifest["city"]).region_words
        con = duckdb.connect()
        cursor = con.execute(
            "SELECT * FROM read_parquet(?) ORDER BY id", [str(raw / "places.parquet")]
        )
        columns = [d[0] for d in cursor.description]
        for values in cursor.fetchall():
            row = dict(zip(columns, values, strict=True))
            name = fix_mojibake(((row["names"] or {}).get("primary") or "").strip())
            if row["operating_status"] == "permanently_closed":
                self.skipped["permanently_closed"] += 1
                continue
            if row["confidence"] is not None and row["confidence"] < MIN_CONFIDENCE:
                self.skipped["low_confidence"] += 1
                continue
            if unconfirmed(row):
                self.skipped["unconfirmed"] += 1
                continue
            if not name:
                self.skipped["no_name"] += 1
                continue
            if row["lat"] is None or row["lon"] is None:
                self.skipped["no_location"] += 1
                continue
            taxonomy = row["taxonomy"] or {}
            categories = [taxonomy.get("primary"), *(taxonomy.get("alternates") or [])]
            categories.append(row["basic_category"])
            address = _first(row["addresses"]) or {}
            line, town = clean_address(
                fix_mojibake(address.get("freeform") or ""),
                fix_mojibake(address.get("locality") or ""),
                address.get("postcode"),
                state_words,
            )
            yield RawPlace(
                source_id=self.id,
                source_place_id=row["id"],
                name=name,
                lat=row["lat"],
                lon=row["lon"],
                data_as_of=as_of,
                categories=list(dict.fromkeys(c for c in categories if c)),
                address=line,
                city=town,
                website=_first(row["websites"]),
                phone=_first(row["phones"]),
                extra={
                    "confidence": row["confidence"],
                    "operating_status": row["operating_status"],
                    "hierarchy": taxonomy.get("hierarchy"),
                    "datasets": sorted({s["dataset"] for s in row["sources"] or []}),
                },
            )

    def texts(self, raw: Path) -> Iterator[RawText]:
        return iter(())
