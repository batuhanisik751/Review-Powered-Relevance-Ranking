"""Dated raw snapshots: DATA_DIR/raw/<source>/<city>/<stamp>/ (docs/plans/phase-2.md Task 2.7)."""

from __future__ import annotations

import json
import re
import shutil
from datetime import UTC, datetime
from pathlib import Path

from engine.config import ConfigError, load_data_dir
from engine.sources.base import City, SourceAdapter

SOURCES = ("overture", "osm", "wikivoyage")
STAMP = re.compile(r"^\d{8}T\d{6}Z$")  # 20261208T231742Z


def make_adapter(source: str, data_dir: Path) -> SourceAdapter:
    # Imported here: each adapter pulls in a heavy library (duckdb, osmium, ...).
    if source == "overture":
        from engine.sources.overture import OvertureAdapter

        return OvertureAdapter()
    if source == "osm":
        from engine.sources.osm import OsmAdapter

        return OsmAdapter(cache_dir=data_dir / "cache")
    if source == "wikivoyage":
        from engine.sources.wikivoyage import WikivoyageAdapter

        return WikivoyageAdapter()
    raise ConfigError(f"unknown source {source!r}; known sources: {', '.join(SOURCES)}")


def new_stamp(now: datetime | None = None) -> str:
    return (now or datetime.now(UTC)).strftime("%Y%m%dT%H%M%SZ")


def source_dir(data_dir: Path, source: str, city: City) -> Path:
    return data_dir / "raw" / source / city.slug


def latest_snapshot(data_dir: Path, source: str, city: City) -> Path | None:
    """The newest complete snapshot: a stamp-named folder with a manifest."""
    folder = source_dir(data_dir, source, city)
    if not folder.is_dir():
        return None
    done = [d for d in folder.iterdir() if STAMP.match(d.name) and (d / "manifest.json").is_file()]
    return max(done, key=lambda d: d.name, default=None)


def take_snapshot(
    adapter: SourceAdapter, city: City, data_dir: Path, *, now: datetime | None = None
) -> Path:
    """Fetch into '<stamp>.part', then rename, so a failed fetch is never read."""
    final = source_dir(data_dir, adapter.id, city) / new_stamp(now)
    partial = final.with_name(final.name + ".part")
    shutil.rmtree(partial, ignore_errors=True)
    try:
        adapter.fetch(city, partial)
    except BaseException:
        shutil.rmtree(partial, ignore_errors=True)
        raise
    partial.rename(final)
    return final


def gather(
    city: City,
    data_dir: Path,
    sources: tuple[str, ...] = SOURCES,
    folders: dict[str, Path] | None = None,
):
    """Read the newest snapshot of each source (or the given folders) and merge them.

    Returns (merged places, notes), where notes holds the snapshot folders, each
    source's fetch time and skip counts, and the merge counts, for the report.
    """
    from collections import Counter

    from engine.ingest.merge import merge

    places, texts = [], []
    notes: dict = {"snapshots": {}, "fetched_at": {}, "skipped": {}, "merge": Counter()}
    for source in sources:
        snapshot = (
            latest_snapshot(data_dir, source, city) if folders is None else folders.get(source)
        )
        if snapshot is None:
            raise ConfigError(
                f"no {source} snapshot for {city.slug}; run: uv run engine fetch --city {city.slug}"
            )
        adapter = make_adapter(source, data_dir)
        places += adapter.places(snapshot)
        texts += adapter.texts(snapshot)
        manifest = json.loads((snapshot / "manifest.json").read_text())
        notes["snapshots"][source] = snapshot.name
        notes["fetched_at"][source] = manifest.get("fetched_at")
        notes["skipped"][source] = dict(adapter.skipped)
    return merge(places, texts, notes["merge"]), notes


def live_snapshots(conn) -> tuple[City, dict[str, Path]]:
    """The city and raw snapshot folders the live index version was built from."""
    from engine.sources.base import load_city

    row = conn.execute("select sources from index_version where status = 'live'").fetchone()
    if row is None:
        raise ConfigError("no live index version; run: uv run engine index build --city <slug>")
    city = load_city(row[0]["city"])
    data_dir = load_data_dir()
    folders = {
        source: source_dir(data_dir, source, city) / stamp
        for source, stamp in row[0].get("snapshots", {}).items()
    }
    for folder in folders.values():
        if not (folder / "manifest.json").is_file():
            raise ConfigError(f"the live index was built from {folder}, which is gone")
    return city, folders
