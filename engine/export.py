"""The OSM-derived data as an ODbL database file (decision 0.8, DATA_SOURCES.md section 2).

The OSMF guidelines ask a derivative database to carry the OpenStreetMap credit and
the ODbL text or a link to it, in the data or its readme; so the CSV starts with them.
"""

from __future__ import annotations

import csv
import json
from collections.abc import Iterable
from datetime import UTC, datetime
from pathlib import Path

from psycopg import Connection

from engine.sources.osm import PLACES_FILE

# Wording from openstreetmap.org/copyright, the OSMF Attribution Guidelines (Databases)
# and the "How to apply" text on opendatacommons.org/licenses/odbl/, read 2026-12-08.
NOTICE = (
    "Data from OpenStreetMap, (c) OpenStreetMap contributors: "
    "https://www.openstreetmap.org/copyright",
    "This database is made available under the Open Database License (ODbL) 1.0: "
    "https://opendatacommons.org/licenses/odbl/1-0/",
    "Any rights in individual contents of the database are licensed under the "
    "Database Contents License: http://opendatacommons.org/licenses/dbcl/1.0/",
)
COLUMNS = ("place_key", "osm_type", "osm_id", "name", "lat", "lon", "tags_json")


def osm_members(conn: Connection) -> list[tuple[str, str]]:
    """(place key, 'node/123') for every OSM record in the live index version."""
    return conn.execute(
        """
        select p.key, s.source_place_id
        from place_source s
        join place p on p.id = s.place_id
        join index_version v on v.id = s.index_version
        where v.status = 'live' and s.source_id = 'osm'
        order by p.key, s.source_place_id
        """
    ).fetchall()


def write_osm_export(members: Iterable[tuple[str, str]], snapshot: Path, out_dir: Path) -> Path:
    """Write the OSM objects behind the given places, with their tags, as a CSV."""
    manifest = json.loads((snapshot / "manifest.json").read_text())
    data_as_of = manifest["data_as_of"][:10]
    records = {}
    with (snapshot / PLACES_FILE).open() as lines:
        for line in lines:
            record = json.loads(line)
            records[f"{record['type']}/{record['id']}"] = record
    out_dir.mkdir(parents=True, exist_ok=True)
    path = out_dir / f"osm-attributes-{data_as_of}.csv"
    partial = path.with_name(path.name + ".part")  # renamed when complete
    exported = datetime.now(UTC).date().isoformat()
    try:
        with partial.open("w", newline="", encoding="utf-8") as out:
            for line in NOTICE:
                out.write(f"# {line}\n")
            out.write(
                f"# OSM data as of {data_as_of} (Geofabrik extract); exported {exported}. "
                "One row per OSM object merged into a place.\n"
            )
            writer = csv.writer(out)
            writer.writerow(COLUMNS)
            for place_key, osm_ref in members:
                record = records.get(osm_ref)
                if record is None:
                    raise ValueError(
                        f"{osm_ref} is in the index but not in snapshot {snapshot.name}"
                    )
                tags = record["tags"]
                writer.writerow(
                    (
                        place_key,
                        record["type"],
                        record["id"],
                        tags.get("name", ""),
                        record["lat"],
                        record["lon"],
                        json.dumps(tags, ensure_ascii=False, sort_keys=True),
                    )
                )
    except BaseException:
        partial.unlink(missing_ok=True)
        raise
    partial.replace(path)
    return path
