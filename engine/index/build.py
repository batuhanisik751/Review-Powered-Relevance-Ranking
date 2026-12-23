"""Load merged places into a new index version, then switch it live in one step.

The live version stays live until the new one is complete and under the size
budget; a failed build deletes its half-built version (docs/plans/phase-2.md 2.7).
"""

from __future__ import annotations

import contextlib
from collections import Counter
from dataclasses import dataclass

from pgvector.psycopg import register_vector
from psycopg import Connection
from psycopg.types.json import Jsonb
from psycopg.types.multirange import Int4Multirange
from psycopg.types.range import Int4Range

from engine.config import load_json_config
from engine.hours import open_minutes
from engine.index.text import chunk_text, profile_text
from engine.ingest.merge import MergedPlace
from engine.sources.base import City

SIZE_BUDGET_BYTES = 700 * 1024**2  # decision 0.1: the free database tier
EMBED_BATCH = 256
BUILD_LOCK = 7_264_001  # advisory lock key: one build at a time
TABLES = ("source", "index_version", "place", "place_source", "chunk")
# A new version with fewer than this share of the live version's places is refused
# unless forced: an empty or broken source shouldn't quietly replace good data.
MIN_KEEP = 0.8


class BuildRefused(RuntimeError):
    """The new version was not switched live; the live version is unchanged."""


class BudgetExceeded(BuildRefused):
    """The new version would push the database over the size budget."""


@dataclass
class BuildReport:
    version_id: int
    model: str
    places: int
    counts_by_source: dict[str, int]  # places with a record from each source
    counts_by_category: dict[str, int]
    chunks: int
    db_bytes: int  # while both versions existed: what the budget is checked against
    table_bytes: dict[str, int]
    data_as_of: dict[str, str]  # newest record date per source
    hours_listed: int  # places whose OpenStreetMap record gives opening hours
    hours_read: int  # of those, the ones engine/hours.py understood
    live: bool = True  # False: built with switch=False, waiting for promote()
    experiment: bool = False  # an eval-only version (status 'experiment')


@dataclass
class Chunk:
    place_key: str
    kind: str
    text: str
    position: int
    source_id: str | None
    source_ref: str | None


def plan_chunks(places: list[MergedPlace], embedder) -> list[Chunk]:
    """A profile per place plus every text, each split to fit the model."""
    attributes_config = load_json_config("attributes")
    chunks: list[Chunk] = []
    for place in places:
        profile = profile_text(place, attributes_config)
        for i, piece in enumerate(chunk_text(profile, embedder.count_tokens, embedder.max_tokens)):
            chunks.append(Chunk(place.key, "profile", piece, i, None, None))
        for text in place.texts:
            pieces = chunk_text(text.text, embedder.count_tokens, embedder.max_tokens)
            for i, piece in enumerate(pieces):
                chunks.append(
                    Chunk(place.key, text.kind, piece, i, text.source_id, text.source_place_id)
                )
    return chunks


def table_sizes(conn: Connection) -> dict[str, int]:
    return {
        table: conn.execute("select pg_total_relation_size(%s::regclass)", (table,)).fetchone()[0]
        for table in TABLES
    }


def _first(place: MergedPlace, field: str):
    value = getattr(place.primary, field)
    return value or next((getattr(m, field) for m in place.members if getattr(m, field)), None)


def _hours(place: MergedPlace) -> tuple[str | None, Int4Multirange | None]:
    """The place's opening hours as written and as minutes of the week (decision F.35)."""
    texts = (m.extra.get("opening_hours") for m in place.members)  # only OpenStreetMap has it
    text = next((t for t in texts if t), None)
    week = open_minutes(text) if text else None
    return text, None if week is None else Int4Multirange([Int4Range(a, b) for a, b in week])


def _upsert_sources(conn: Connection) -> None:
    for s in load_json_config("sources")["sources"]:
        conn.execute(
            """
            insert into source (id, name, license, attribution, url) values (%s, %s, %s, %s, %s)
            on conflict (id) do update set name = excluded.name, license = excluded.license,
                attribution = excluded.attribution, url = excluded.url
            """,
            (s["id"], s["name"], s["license"], s["attribution"], s["url"]),
        )


def _check_size(
    conn: Connection, places: list[MergedPlace], expect_sources: tuple[str, ...], force: bool
) -> None:
    if force:
        return
    present = {m.source_id for p in places for m in p.members}
    missing = [s for s in expect_sources if s not in present]
    if missing:
        raise BuildRefused(
            f"no places from {', '.join(missing)}; the live version is unchanged. "
            "Check that source's snapshot, or pass --force to build without it."
        )
    live = conn.execute(
        "select count(*) from place p join index_version v on v.id = p.index_version "
        "where v.status = 'live'"
    ).fetchone()[0]
    if live and len(places) < MIN_KEEP * live:
        raise BuildRefused(
            f"the new version has {len(places)} places, the live one {live} (more than "
            f"{1 - MIN_KEEP:.0%} fewer); the live version is unchanged. "
            "Check the snapshots, or pass --force if the drop is expected."
        )


def _vacuum(conn: Connection) -> None:
    """Make the space of deleted versions reusable, so the budget check doesn't count it."""
    conn.execute("vacuum (analyze) place, place_source, chunk")


def _load(
    conn: Connection, version: int, city: City, places: list[MergedPlace], embedder, batch: int
) -> int:
    # Region and country are the city's (E96): every place is inside its box, which lies in
    # one state, and the sources' own fields are left out of the cleaned address text.
    with conn.transaction(), conn.cursor() as cur:
        cur.executemany(
            """
            insert into place (index_version, key, source_id, source_place_id, name, categories,
                address, city, town_from_osm, region, country, lat, lon, attributes, website,
                phone, data_as_of, opening_hours, open_minutes)
            values (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
            """,
            [
                (
                    version,
                    p.key,
                    p.primary.source_id,
                    p.primary.source_place_id,
                    p.primary.name,
                    p.categories,
                    _first(p, "address"),
                    _first(p, "city") or p.town,
                    _first(p, "city") is None and p.town is not None,
                    city.region,
                    city.country,
                    p.primary.lat,
                    p.primary.lon,
                    Jsonb(p.attributes),
                    _first(p, "website"),
                    _first(p, "phone"),
                    p.primary.data_as_of,
                    *_hours(p),
                )
                for p in places
            ],
        )
    ids = dict(conn.execute("select key, id from place where index_version = %s", (version,)))
    with conn.transaction(), conn.cursor() as cur:
        cur.executemany(
            "insert into place_source (place_id, index_version, source_id, source_place_id) "
            "values (%s, %s, %s, %s)",
            [
                (ids[p.key], version, m.source_id, m.source_place_id)
                for p in places
                for m in p.members
            ],
        )
    chunks = plan_chunks(places, embedder)
    for start in range(0, len(chunks), batch):
        part = chunks[start : start + batch]
        vectors = embedder.embed_documents([c.text for c in part])
        if vectors.shape != (len(part), embedder.dim):
            raise ValueError(f"embedder returned shape {vectors.shape} for {len(part)} texts")
        with conn.transaction(), conn.cursor() as cur:
            cur.executemany(
                "insert into chunk (place_id, index_version, kind, text, embedding, source_id, "
                "source_ref, position) values (%s, %s, %s, %s, %s, %s, %s, %s)",
                [
                    (
                        ids[c.place_key],
                        version,
                        c.kind,
                        c.text,
                        v,
                        c.source_id,
                        c.source_ref,
                        c.position,
                    )
                    for c, v in zip(part, vectors, strict=True)
                ],
            )
    return len(chunks)


def _megabytes(n: int) -> str:
    return f"{n / 1024**2:.1f} MB"


def build_index(
    conn: Connection,
    city: City,
    places: list[MergedPlace],
    embedder,
    *,
    budget_bytes: int = SIZE_BUDGET_BYTES,
    batch_size: int = EMBED_BATCH,
    fetched_at: dict[str, str] | None = None,
    snapshots: dict[str, str] | None = None,
    expect_sources: tuple[str, ...] = (),
    force: bool = False,
    switch: bool = True,
    experiment: bool = False,
) -> BuildReport:
    """Build a new index version from merged places and make it the live one.

    conn must be in autocommit mode: each step commits on its own, so a crash
    leaves a 'building' version that the next build deletes. It must also be a
    direct session, not a transaction-mode pooler: the build lock is per session.
    snapshots names the raw snapshot used per source; the export and the spot check
    read the same ones. Refuses (BuildRefused) a version missing one of
    expect_sources or much smaller than the live one, unless force is set.
    With switch=False the finished version stays 'building' (with its fetched_at
    kept in index_version.sources) until promote() switches it live, so the eval
    gate can compare it with the live one first.
    With experiment=True the finished version gets status 'experiment' (switch is
    ignored, fetch times are left alone): an eval-only version for comparing models,
    which later builds keep and promote() and the gate never touch. A crash still
    leaves 'building', which the next build deletes; an experiment build leaves a
    finished version that waits for promote alone.
    """
    if not conn.autocommit:
        raise ValueError("build_index needs a connection with autocommit=True")
    register_vector(conn)
    conn.execute("select pg_advisory_lock(%s)", (BUILD_LOCK,))
    try:
        # An experiment build keeps a finished version that waits for the gate and promote.
        # The version kept for rollback (decision 8.6) goes too, so a build never holds
        # more than two versions (live and the new one), as before rollback existed.
        leftovers = (
            "delete from index_version where status = 'retired' or (status = 'building'"
            + (" and not coalesce(sources -> 'complete' = 'true', false)" if experiment else "")
            + ")"
        )
        if conn.execute(leftovers).rowcount:
            _vacuum(conn)
        _check_size(conn, places, expect_sources, force)
        _upsert_sources(conn)
        data_as_of = {}
        for place in places:
            for m in place.members:
                day = m.data_as_of.isoformat()
                data_as_of[m.source_id] = max(data_as_of.get(m.source_id, day), day)
        version = conn.execute(
            "insert into index_version (sources, embed_model, dim) values (%s, %s, %s) "
            "returning id",
            (
                Jsonb(
                    {
                        "city": city.slug,
                        "data_as_of": data_as_of,
                        "snapshots": snapshots or {},
                        "fetched_at": fetched_at or {},
                    }
                ),
                embedder.key,
                embedder.dim,
            ),
        ).fetchone()[0]
        try:
            chunks = _load(conn, version, city, places, embedder, batch_size)
            db_bytes = conn.execute("select pg_database_size(current_database())").fetchone()[0]
            tables = table_sizes(conn)
            if db_bytes > budget_bytes:
                detail = ", ".join(f"{t} {_megabytes(b)}" for t, b in tables.items())
                raise BudgetExceeded(
                    f"database would be {_megabytes(db_bytes)}, over the "
                    f"{_megabytes(budget_bytes)} budget; the live version is unchanged. "
                    f"Table sizes: {detail}"
                )
            if experiment:
                conn.execute(
                    "update index_version set status = 'experiment' where id = %s", (version,)
                )
            elif switch:
                _switch(conn, version, fetched_at or {})
            else:
                # Finished: only now may the gate compare it and promote() switch it live.
                conn.execute(
                    "update index_version set sources = sources || '{\"complete\": true}' "
                    "where id = %s",
                    (version,),
                )
        except BaseException:
            # If even this fails (say the connection died), the next build deletes it.
            with contextlib.suppress(Exception):
                conn.execute(
                    "delete from index_version where id = %s and status = 'building'", (version,)
                )
                _vacuum(conn)
            raise
        if switch and not experiment:
            _vacuum(conn)
    finally:
        with contextlib.suppress(Exception):
            conn.execute("select pg_advisory_unlock(%s)", (BUILD_LOCK,))

    sources = Counter(s for p in places for s in {m.source_id for m in p.members})
    categories = Counter(c for p in places for c in p.categories)
    hours = [week for text, week in map(_hours, places) if text]
    return BuildReport(
        version_id=version,
        model=embedder.key,
        places=len(places),
        counts_by_source=dict(sources.most_common()),
        counts_by_category=dict(categories.most_common()),
        chunks=chunks,
        db_bytes=db_bytes,
        table_bytes=tables,
        data_as_of=data_as_of,
        hours_listed=len(hours),
        hours_read=sum(week is not None for week in hours),
        live=switch and not experiment,
        experiment=experiment,
    )


def _switch(conn: Connection, version: int, fetched_at: dict[str, str]) -> None:
    """Make version live in one transaction and record its fetch times. The old live
    version is kept as 'retired' for `engine index rollback` until the next build starts
    (decision 8.6); any older retired one is dropped, so at most one is kept."""
    with conn.transaction():
        conn.execute("delete from index_version where status = 'retired'")
        conn.execute("update index_version set status = 'retired' where status = 'live'")
        conn.execute("update index_version set status = 'live' where id = %s", (version,))
        _record_fetch_times(conn, fetched_at)


def _record_fetch_times(conn: Connection, fetched_at: dict[str, str]) -> None:
    for source, when in fetched_at.items():
        conn.execute("update source set fetched_at = %s where id = %s", (when, source))


def rollback(conn: Connection) -> int:
    """Switch the retired version (the one live before the last switch) back live, and
    keep the one it replaces as retired, so another rollback switches back again. The
    sources' fetch times follow the version that is live. Returns the new live id.

    conn must be in autocommit mode, like promote; holds the build lock.
    """
    if not conn.autocommit:
        raise ValueError("rollback needs a connection with autocommit=True")
    conn.execute("select pg_advisory_lock(%s)", (BUILD_LOCK,))
    try:
        rows = dict(
            conn.execute(
                "select status, id from index_version where status in ('live', 'retired')"
            ).fetchall()
        )
        if "retired" not in rows or "live" not in rows:
            raise BuildRefused(
                "no previous version to roll back to: one is kept only after a switch, "
                "until the next build starts"
            )
        live, back = int(rows["live"]), int(rows["retired"])
        with conn.transaction():
            # One live row at a time (index_version_one_live), so the old one steps aside.
            conn.execute("update index_version set status = 'building' where id = %s", (live,))
            conn.execute("update index_version set status = 'live' where id = %s", (back,))
            conn.execute("update index_version set status = 'retired' where id = %s", (live,))
            row = conn.execute(
                "select sources -> 'fetched_at' from index_version where id = %s", (back,)
            ).fetchone()
            _record_fetch_times(conn, row[0] or {})
    finally:
        with contextlib.suppress(Exception):
            conn.execute("select pg_advisory_unlock(%s)", (BUILD_LOCK,))
    return back


def promote(conn: Connection, version: int | None = None) -> int:
    """Switch the finished building version (or the one given) live; returns its id.

    Only a version whose build completed (sources.complete) is switched, never one a
    crashed build left behind.

    conn must be in autocommit mode, like build_index. Holds the build lock, so a
    promote can't run during a build.
    """
    if not conn.autocommit:
        raise ValueError("promote needs a connection with autocommit=True")
    conn.execute("select pg_advisory_lock(%s)", (BUILD_LOCK,))
    try:
        rows = conn.execute(
            "select id, sources -> 'fetched_at' from index_version where status = 'building' "
            "and sources -> 'complete' = 'true' and (%s::bigint is null or id = %s) "
            "order by id desc",
            (version, version),
        ).fetchall()
        if not rows:
            which = f"version {version} is not" if version is not None else "no building version"
            raise BuildRefused(f"{which} waiting to go live; run engine index build first")
        version_id, fetched_at = rows[0]
        _switch(conn, version_id, fetched_at or {})
        _vacuum(conn)
    finally:
        with contextlib.suppress(Exception):
            conn.execute("select pg_advisory_unlock(%s)", (BUILD_LOCK,))
    return int(version_id)


def drop_experiments(conn: Connection) -> int:
    """Delete every experiment version (and its places and chunks); returns how many.

    conn must be in autocommit mode. Holds the build lock, like build_index.
    """
    if not conn.autocommit:
        raise ValueError("drop_experiments needs a connection with autocommit=True")
    conn.execute("select pg_advisory_lock(%s)", (BUILD_LOCK,))
    try:
        dropped = conn.execute("delete from index_version where status = 'experiment'").rowcount
        if dropped:
            _vacuum(conn)
    finally:
        with contextlib.suppress(Exception):
            conn.execute("select pg_advisory_unlock(%s)", (BUILD_LOCK,))
    return dropped


def format_report(report: BuildReport, top_categories: int = 15) -> str:
    if report.experiment:
        state = "an experiment version, for the eval only (engine index drop-experiments)"
    elif report.live:
        state = "live"
    else:
        state = "built, not live yet (engine index promote)"
    lines = [
        f"index version {report.version_id} is {state} (model {report.model})",
        f"places: {report.places}; chunks: {report.chunks}",
        "places with a record from: "
        + ", ".join(f"{s} {n}" for s, n in report.counts_by_source.items()),
        "data as of: " + ", ".join(f"{s} {d}" for s, d in sorted(report.data_as_of.items())),
        f"opening hours: {report.hours_read} of the {report.hours_listed} places that list them "
        "read",
        f"top {top_categories} categories: "
        + ", ".join(
            f"{c} {n}" for c, n in list(report.counts_by_category.items())[:top_categories]
        ),
        f"database size during the build: {_megabytes(report.db_bytes)} "
        f"(budget {_megabytes(SIZE_BUDGET_BYTES)})",
        "tables: " + ", ".join(f"{t} {_megabytes(b)}" for t, b in report.table_bytes.items()),
    ]
    return "\n".join(lines)
