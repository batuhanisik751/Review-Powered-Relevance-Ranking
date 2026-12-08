"""Overture Maps Places: business listings (docs/DATA_SOURCES.md section 1)."""

from __future__ import annotations

import json
import urllib.request
from collections import Counter
from collections.abc import Iterator
from datetime import UTC, date, datetime
from pathlib import Path

import duckdb

from engine.sources.base import City, RawPlace, RawText

STAC_CATALOG = "https://stac.overturemaps.org/catalog.json"
# Overture's confidence is about existence and isn't calibrated across providers
# (DATA_SOURCES.md section 1). 0.5 drops the least certain ~6% of Boston's rows
# (2026-11-18.0 release); see DECISIONS.md 2.8.
MIN_CONFIDENCE = 0.5
PLACES_GLOB = "s3://overturemaps-us-west-2/release/{release}/theme=places/type=place/*"
COLUMNS = (
    "id, names, basic_category, taxonomy, confidence, operating_status, "
    "addresses, websites, phones, brand, sources, "
    "(bbox.xmin + bbox.xmax) / 2 AS lon, (bbox.ymin + bbox.ymax) / 2 AS lat"
)


def latest_release() -> str:
    with urllib.request.urlopen(STAC_CATALOG, timeout=30) as response:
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


def _first(items):
    return items[0] if items else None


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
        con = duckdb.connect()
        cursor = con.execute(
            "SELECT * FROM read_parquet(?) ORDER BY id", [str(raw / "places.parquet")]
        )
        columns = [d[0] for d in cursor.description]
        for values in cursor.fetchall():
            row = dict(zip(columns, values, strict=True))
            name = ((row["names"] or {}).get("primary") or "").strip()
            if row["operating_status"] == "permanently_closed":
                self.skipped["permanently_closed"] += 1
                continue
            if row["confidence"] is not None and row["confidence"] < MIN_CONFIDENCE:
                self.skipped["low_confidence"] += 1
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
            street = ", ".join(p for p in (address.get("freeform"), address.get("locality")) if p)
            yield RawPlace(
                source_id=self.id,
                source_place_id=row["id"],
                name=name,
                lat=row["lat"],
                lon=row["lon"],
                data_as_of=as_of,
                categories=list(dict.fromkeys(c for c in categories if c)),
                address=street or None,
                city=address.get("locality"),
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
