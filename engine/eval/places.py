"""What the label tool shows about a place, and the alias map for labels."""

from __future__ import annotations

from dataclasses import dataclass

SNIPPET_CHARS = 300


@dataclass(frozen=True)
class PlaceCard:
    key: str
    name: str
    categories: list[str]
    address: str | None
    attributes: list[str]  # the attributes that are true, sorted
    snippet: str
    osm_url: str
    lat: float
    lon: float


def _version(conn, version: int | None) -> int | None:
    if version is not None:
        from engine.eval.systems import EvalSetupError

        ids = [int(r[0]) for r in conn.execute("select id from index_version order by id")]
        if version not in ids:
            have = ", ".join(map(str, ids)) or "none"
            raise EvalSetupError(f"index version {version} doesn't exist (versions: {have})")
        return version
    row = conn.execute("select id from index_version where status = 'live'").fetchone()
    return None if row is None else int(row[0])


def alias_map(conn, version: int | None = None) -> dict[str, str]:
    """Place key, and every member's "<source_id>:<source_place_id>", -> place key."""
    version = _version(conn, version)
    if version is None:
        return {}
    rows = conn.execute(
        """
        select p.key, s.source_id || ':' || s.source_place_id
        from place p
        join place_source s on s.place_id = p.id and s.index_version = p.index_version
        where p.index_version = %s
        """,
        (version,),
    ).fetchall()
    out = {key: key for key, _ in rows}
    for key, member in rows:
        out.setdefault(member, key)
    return out


def osm_url(lat: float, lon: float) -> str:
    lat, lon = round(lat, 6), round(lon, 6)  # about 0.1 m
    return f"https://www.openstreetmap.org/?mlat={lat}&mlon={lon}#map=19/{lat}/{lon}"


def card_attributes(attributes: dict | None) -> list[str]:
    """The attributes a place has, for its card: those that are true, and wheelchair access,
    which is stored as "yes", "limited" or "no" (E99)."""
    shown = []
    for key, value in (attributes or {}).items():
        if value is True or value == "yes":
            shown.append(key)
        elif value == "limited":
            shown.append(f"{key} (limited)")
    return sorted(shown)


def _cut(text: str, limit: int = SNIPPET_CHARS) -> str:
    text = " ".join(text.split())
    if len(text) <= limit:
        return text
    return text[:limit].rsplit(" ", 1)[0] + " …"


def place_cards(
    conn, keys: list[str], query_text: str, version: int | None = None
) -> dict[str, PlaceCard]:
    """Cards for the keys found in the (live) version; the snippet is the place's
    chunk that best matches any query word, else its profile."""
    version = _version(conn, version)
    if version is None or not keys:
        return {}
    words = " or ".join(w for w in query_text.replace('"', " ").split() if w.lower() != "or")
    rows = conn.execute(
        """
        select p.key, p.name, p.categories, p.address, p.attributes, p.lat, p.lon,
               (select c.text from chunk c
                where c.place_id = p.id and c.index_version = p.index_version
                order by ts_rank_cd(c.tsv, websearch_to_tsquery('english', %s)) desc,
                         (c.kind = 'profile') desc, c.position, c.id
                limit 1)
        from place p
        where p.index_version = %s and p.key = any(%s)
        """,
        (words, version, list(keys)),
    ).fetchall()
    return {
        key: PlaceCard(
            key=key,
            name=name,
            categories=list(categories or []),
            address=address,
            attributes=card_attributes(attributes),
            snippet=_cut(snippet or ""),
            osm_url=osm_url(lat, lon),
            lat=lat,
            lon=lon,
        )
        for key, name, categories, address, attributes, lat, lon, snippet in rows
    }


def place_names(conn, keys: list[str], version: int | None = None) -> dict[str, str]:
    version = _version(conn, version)
    if version is None or not keys:
        return {}
    rows = conn.execute(
        "select key, name from place where index_version = %s and key = any(%s)",
        (version, list(set(keys))),
    ).fetchall()
    return dict(rows)
