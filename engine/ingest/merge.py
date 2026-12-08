"""Merge the same place from several sources into one (docs/plans/phase-2.md Task 2.4)."""

from __future__ import annotations

import math
import re
import unicodedata
from collections import Counter, defaultdict
from collections.abc import Iterable
from dataclasses import dataclass, field

from rapidfuzz import fuzz

from engine.sources.base import RawPlace, RawText

SOURCE_PRIORITY = ("overture", "osm", "wikivoyage")
MATCH_RADIUS_M = 50
NAME_MATCH = 85
EARTH_RADIUS_M = 6_371_008.8  # mean Earth radius (IUGG)
CELL_DEG = 0.001  # grid cell; at least 82 m wide at Boston's latitude, more than the radius


@dataclass
class MergedPlace:
    key: str
    primary: RawPlace
    members: list[RawPlace]
    attributes: dict = field(default_factory=dict)
    categories: list[str] = field(default_factory=list)
    texts: list[RawText] = field(default_factory=list)


def normalize_name(name: str) -> str:
    """Lowercase, no accents or punctuation, '&' as 'and', no leading 'the'.

    A final 's' is dropped from words over 3 letters, so possessives and plurals
    match ("Otto's Pizza" and "OTTO", "Costellos" and "Costello's").
    """
    text = unicodedata.normalize("NFKD", name)
    text = "".join(c for c in text if not unicodedata.combining(c)).lower()
    text = text.replace("&", " and ")
    text = re.sub(r"['\u2019`]", "", text)  # Peet's -> peets, not peet s
    text = re.sub(r"[^\w\s]|_", " ", text)
    words = [w[:-1] if len(w) > 3 and w.endswith("s") else w for w in text.split()]
    if len(words) > 1 and words[0] == "the":
        words = words[1:]
    return " ".join(words)


def distance_m(a: RawPlace, b: RawPlace) -> float:
    """Great-circle distance in meters (haversine)."""
    lat1, lon1, lat2, lon2 = map(math.radians, (a.lat, a.lon, b.lat, b.lon))
    h = (
        math.sin((lat2 - lat1) / 2) ** 2
        + math.cos(lat1) * math.cos(lat2) * math.sin((lon2 - lon1) / 2) ** 2
    )
    return 2 * EARTH_RADIUS_M * math.asin(math.sqrt(h))


def names_match(a: str, b: str) -> bool:
    return bool(a and b) and fuzz.token_set_ratio(a, b) >= NAME_MATCH


def _cell(place: RawPlace) -> tuple[int, int]:
    return math.floor(place.lat / CELL_DEG), math.floor(place.lon / CELL_DEG)


def _priority(source_id: str) -> int:
    return (
        SOURCE_PRIORITY.index(source_id) if source_id in SOURCE_PRIORITY else len(SOURCE_PRIORITY)
    )


def merge(
    places: Iterable[RawPlace], texts: Iterable[RawText], stats: Counter | None = None
) -> list[MergedPlace]:
    """Merge places across sources and attach their texts.

    stats, if given, gets counts of merges and of texts that matched no place.
    """
    stats = stats if stats is not None else Counter()
    by_source: dict[str, list[RawPlace]] = defaultdict(list)
    for place in places:
        by_source[place.source_id].append(place)

    groups: list[MergedPlace] = []
    names: list[set[str]] = []  # normalized names of each group's members
    grid: dict[tuple[int, int], list[int]] = defaultdict(list)

    def add_group(place: RawPlace) -> None:
        groups.append(
            MergedPlace(
                key=f"{place.source_id}:{place.source_place_id}", primary=place, members=[place]
            )
        )
        names.append({normalize_name(place.name)})
        grid[_cell(place)].append(len(groups) - 1)

    for source in sorted(by_source, key=_priority):
        incoming = by_source[source]
        pairs = []
        for i, place in enumerate(incoming):
            name = normalize_name(place.name)
            lat_cell, lon_cell = _cell(place)
            for d_lat in (-1, 0, 1):
                for d_lon in (-1, 0, 1):
                    for g in grid.get((lat_cell + d_lat, lon_cell + d_lon), ()):
                        group = groups[g]
                        if any(m.source_id == source for m in group.members):
                            continue
                        dist = distance_m(place, group.primary)
                        if dist <= MATCH_RADIUS_M and any(names_match(name, n) for n in names[g]):
                            pairs.append((dist, i, g))
        # Closest pairs first: each place joins its nearest free group, and each
        # group takes the nearest place of this source.
        taken_places: set[int] = set()
        taken_groups: set[int] = set()
        for _, i, g in sorted(pairs):
            if i in taken_places or g in taken_groups:
                continue
            taken_places.add(i)
            taken_groups.add(g)
            groups[g].members.append(incoming[i])
            names[g].add(normalize_name(incoming[i].name))
            stats[f"merged_{source}"] += 1
        for i, place in enumerate(incoming):
            if i not in taken_places:
                add_group(place)

    owner: dict[tuple[str, str], int] = {}
    by_name: dict[str, list[int]] = defaultdict(list)
    for g, group in enumerate(groups):
        for member in group.members:
            owner[(member.source_id, member.source_place_id)] = g
        for name in names[g]:
            by_name[name].append(g)
        attributes: dict = {}
        for member in group.members:  # already in priority order
            for key, value in member.attributes.items():
                attributes.setdefault(key, value)
        group.attributes = attributes
        group.categories = list(dict.fromkeys(c for m in group.members for c in m.categories))

    for text in texts:
        g = owner.get((text.source_id, text.source_place_id))
        if g is None and text.name:
            candidates = set(by_name.get(normalize_name(text.name), ()))
            if len(candidates) == 1:
                g = candidates.pop()
                stats["texts_matched_by_name"] += 1
            else:
                stats["texts_ambiguous" if candidates else "texts_unmatched"] += 1
                continue
        elif g is None:
            stats["texts_unmatched"] += 1
            continue
        groups[g].texts.append(text)
    stats["places"] = len(groups)
    return groups
