"""Spot checks: random live places next to the raw source records they were built from, and
how far embeddings moved between two index versions."""

from __future__ import annotations

import json
import math
from collections.abc import Callable
from dataclasses import dataclass

from psycopg import Connection

from engine.sources.base import RawPlace


@dataclass(frozen=True)
class DriftReport:
    pairs: int  # chunk texts found in both versions
    max_cos_distance: float


def embed_drift(conn: Connection, a: int, b: int) -> DriftReport:
    """The largest cosine distance between the embeddings one chunk text has in versions `a`
    and `b`. The same model on another machine should give the same vectors up to float
    noise. Each text counts once per version (its first chunk)."""
    row = conn.execute(
        """
        with a as (
            select distinct on (text) text, embedding from chunk
            where index_version = %(a)s and embedding is not null order by text, id
        ), b as (
            select distinct on (text) text, embedding from chunk
            where index_version = %(b)s and embedding is not null order by text, id
        )
        select count(*), coalesce(max(a.embedding <=> b.embedding), 0)
        from a join b using (text)
        """,
        {"a": a, "b": b},
    ).fetchone()
    pairs, distance = row
    if pairs == 0:
        raise ValueError(
            f"index versions {a} and {b} share no chunk text, so there is nothing to compare"
        )
    return DriftReport(pairs=pairs, max_cos_distance=float(distance))


def sample(conn: Connection, n: int, seed: int) -> list[dict]:
    """n live places, the same ones for the same seed and index version."""
    rows = conn.execute(
        """
        select p.id, p.key, p.name, p.address, p.categories, p.attributes, p.lat, p.lon,
            (select count(*) from chunk c where c.place_id = p.id and c.kind <> 'profile')
        from place p join index_version v on v.id = p.index_version
        where v.status = 'live'
        order by md5(p.key || ':' || %s::text)
        limit %s
        """,
        (seed, n),
    ).fetchall()
    places = []
    for pid, key, name, address, categories, attributes, lat, lon, texts in rows:
        members = conn.execute(
            "select source_id, source_place_id from place_source where place_id = %s "
            "order by source_id, source_place_id",
            (pid,),
        ).fetchall()
        places.append(
            {
                "key": key,
                "name": name,
                "address": address,
                "categories": categories,
                "attributes": attributes,
                "lat": lat,
                "lon": lon,
                "text_chunks": texts,
                "members": members,
            }
        )
    return places


def _meters(lat1: float, lon1: float, lat2: float, lon2: float) -> int:
    dy = (lat2 - lat1) * 111_132
    dx = (lon2 - lon1) * 111_320 * math.cos(math.radians(lat1))
    return round(math.hypot(dx, dy))


def format_sample(places: list[dict], lookup: Callable[[str, str], RawPlace | None]) -> str:
    lines = []
    for i, p in enumerate(places, 1):
        lines.append(f"{i}. {p['name']}  [{p['key']}]  ({p['lat']:.6f}, {p['lon']:.6f})")
        lines.append(
            f"   index: {', '.join(p['categories']) or '-'}; {json.dumps(p['attributes'])}; "
            f"{p['address'] or 'no address'}; {p['text_chunks']} text chunk(s)"
        )
        for source, ref in p["members"]:
            raw = lookup(source, ref)
            if raw is None:
                lines.append(f"   - {source} {ref}: not in the snapshot")
                continue
            away = _meters(p["lat"], p["lon"], raw.lat, raw.lon)
            details = [f'"{raw.name}"', raw.address or "no address", ", ".join(raw.categories)]
            if raw.attributes:
                details.append(json.dumps(raw.attributes))
            lines.append(f"   - {source} {ref}: {'; '.join(details)}; {away} m away")
    return "\n".join(lines)
