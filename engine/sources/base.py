"""Shared types for source adapters."""

from __future__ import annotations

import unicodedata
from collections.abc import Iterator
from dataclasses import dataclass, field
from datetime import date
from pathlib import Path
from typing import Protocol

from engine.config import ConfigError, load_json_config


@dataclass(frozen=True)
class City:
    """A supported city, loaded from config/cities.json."""

    slug: str
    name: str
    bbox: tuple[float, float, float, float]  # min_lon, min_lat, max_lon, max_lat
    center: tuple[float, float]  # lat, lon
    aliases: list[str]
    osm_extract: str | None = None  # Geofabrik extract that covers the bbox
    wikivoyage_page: str | None = None  # article whose '<page>/' subpages hold listings
    region_words: tuple[str, ...] = ()  # the state's name and short forms ("MA")
    town_admin_level: str | None = None  # OSM admin_level of the towns around the city
    region: str | None = None  # the state, as /api/v1/cities gives it ("Massachusetts")
    country: str | None = None  # ISO 3166-1 alpha-2 ("US")


@dataclass(frozen=True)
class RawPlace:
    """One place as a source describes it, before merging."""

    source_id: str
    source_place_id: str
    name: str
    lat: float
    lon: float
    data_as_of: date
    categories: list[str] = field(default_factory=list)
    address: str | None = None
    city: str | None = None
    attributes: dict[str, str | bool] = field(default_factory=dict)
    rating: float | None = None
    rating_count: int | None = None
    website: str | None = None
    phone: str | None = None
    extra: dict = field(default_factory=dict)  # source-specific fields, kept for spot checks


@dataclass(frozen=True)
class RawText:
    """Free text about a place (a description or a review)."""

    source_id: str
    source_place_id: str
    kind: str  # 'description' or 'review'
    text: str
    name: str | None = None  # for matching texts that have no coordinates
    address: str | None = None


class SourceAdapter(Protocol):
    id: str

    def fetch(self, city: City, out_dir: Path) -> Path:
        """Download raw files into out_dir and return it."""
        ...

    def places(self, raw: Path) -> Iterator[RawPlace]: ...

    def texts(self, raw: Path) -> Iterator[RawText]: ...


def load_city(slug: str) -> City:
    for entry in load_json_config("cities")["cities"]:
        if entry["slug"] == slug:
            box = entry["bbox"]
            return City(
                slug=entry["slug"],
                name=entry["name"],
                bbox=(box["min_lon"], box["min_lat"], box["max_lon"], box["max_lat"]),
                center=(entry["center"]["lat"], entry["center"]["lon"]),
                aliases=list(entry.get("aliases", [])),
                osm_extract=entry.get("osm_extract"),
                wikivoyage_page=entry.get("wikivoyage_page"),
                region_words=tuple(
                    w for w in (entry.get("region"), *entry.get("region_short", [])) if w
                ),
                town_admin_level=entry.get("town_admin_level"),
                region=entry.get("region"),
                country=entry.get("country"),
            )
    raise ConfigError(f"unknown city {slug!r}; supported cities are listed in config/cities.json")


def in_bbox(city: City, lat: float, lon: float) -> bool:
    min_lon, min_lat, max_lon, max_lat = city.bbox
    return min_lat <= lat <= max_lat and min_lon <= lon <= max_lon


_MOJIBAKE_MARKS = ("Ã", "Â", "â€")


def fix_mojibake(text: str) -> str:
    """UTF-8 text that was read as Windows-1252 ("CafÃ©"), put back ("Café").

    Only text with the telltale marks is tried, and only a clean round trip is kept, so
    text that is already right is left alone.
    """
    if not any(mark in text for mark in _MOJIBAKE_MARKS):
        return text
    try:
        return text.encode("cp1252").decode("utf-8")
    except (UnicodeEncodeError, UnicodeDecodeError):
        return text


def is_latin(text: str) -> bool:
    """Whether every letter in text is a Latin one ("Boston", not "Бостон")."""
    return all(not c.isalpha() or "LATIN" in unicodedata.name(c, "") for c in text)
