"""The eval query set: eval/queries.yaml, checked and frozen with a content hash.

The user writes every query (decision 4.3). A frozen set is refused once edited,
so dev and test numbers always refer to the same queries.
"""

from __future__ import annotations

import hashlib
import re
from collections import Counter
from dataclasses import dataclass
from pathlib import Path

from engine.config import REPO_ROOT, load_json_config
from engine.eval.yamlfile import read_yaml
from engine.gazetteer import normalize, widened_bbox
from engine.sources.base import load_city

EVAL_DIR = REPO_ROOT / "eval"
QUERIES_PATH = EVAL_DIR / "queries.yaml"
LOCK_PATH = EVAL_DIR / "queries.lock"

INTENTS = ("cuisine", "attribute", "vibe", "dish", "location", "combined")
SPLITS = ("dev", "test")
SPLIT_SIZES = {"dev": 40, "test": 20}  # decision 4.2
MAX_TEXT = 200  # the API's query limit (MAX_Q_CHARS in web/lib/api/schemas.ts)
FIELDS = {"id", "text", "city", "intents", "split", "user_location"}
ID_PATTERN = re.compile(r"^[a-z0-9_-]{1,32}$")
# The API turns control characters into spaces, then trims (queryText in
# web/lib/api/schemas.ts); JavaScript's trim also takes a BOM.
CONTROL = re.compile(r"[\x00-\x1f\x7f-\x9f]")
EDGES = re.compile(r"^[\s\ufeff]+|[\s\ufeff]+$")


def api_text(text: str) -> str:
    """The query as the API reads it."""
    return EDGES.sub("", CONTROL.sub(" ", text))


@dataclass(frozen=True)
class Query:
    id: str
    text: str
    city: str
    intents: tuple[str, ...]
    split: str
    user_location: tuple[float, float] | None  # (lat, lon)


class QuerySetError(ValueError):
    """The query file has problems; the message lists every one, one per line."""


def _city_slugs() -> set[str]:
    return {c["slug"] for c in load_json_config("cities")["cities"]}


def _around(city: str, lat: float, lon: float) -> bool:
    """Whether the API would search a user here from that city: inside its box widened by
    freeRadiusKm (web/lib/search/search.ts resolveCity), else it adds location_outside_city."""
    min_lon, min_lat, max_lon, max_lat = widened_bbox(
        load_city(city), load_json_config("weights")["freeRadiusKm"]
    )
    return min_lat <= lat <= max_lat and min_lon <= lon <= max_lon


def _location(value, problems: list[str], where: str) -> tuple[float, float] | None:
    if value is None:
        return None
    if not isinstance(value, dict) or set(value) != {"lat", "lon"}:
        problems.append(f"{where}: user_location must be {{lat: <number>, lon: <number>}}")
        return None
    lat, lon = value["lat"], value["lon"]
    if not all(isinstance(v, int | float) and not isinstance(v, bool) for v in (lat, lon)):
        problems.append(f"{where}: user_location lat and lon must be numbers")
        return None
    if not -90 <= lat <= 90:
        problems.append(f"{where}: user_location lat must be from -90 to 90")
        return None
    if not -180 <= lon <= 180:
        problems.append(f"{where}: user_location lon must be from -180 to 180")
        return None
    return (float(lat), float(lon))


def _parse(raw, problems: list[str]) -> list[Query]:
    if raw is None:
        return []
    if not isinstance(raw, list):
        problems.append("the file must be a list of queries")
        return []
    cities = _city_slugs()
    near_me = [normalize(p) for p in load_json_config("query_words")["near_me"]]
    queries: list[Query] = []
    ids: set[str] = set()
    texts: dict[str, str] = {}
    for n, row in enumerate(raw, 1):
        if not isinstance(row, dict):
            problems.append(f"query {n}: must be a mapping of fields")
            continue
        qid = row.get("id")
        where = f"query {n} ({qid})" if qid is not None else f"query {n}"
        for field in sorted(set(row) - FIELDS, key=str):
            problems.append(f"{where}: unknown field {field!r}")
        if qid is None:
            problems.append(f"{where}: id is missing")
        elif not isinstance(qid, str) or not ID_PATTERN.fullmatch(qid):
            problems.append(f"{where}: id must match {ID_PATTERN.pattern}")
        elif qid in ids:
            problems.append(f"{where}: duplicate id {qid!r}")
        else:
            ids.add(qid)
        text = row.get("text")
        if text is not None and not isinstance(text, str):
            problems.append(f"{where}: text must be text, not {text!r}")
            text = ""
        elif not text or not api_text(text):
            problems.append(f"{where}: text is missing")
            text = ""
        else:
            text = text.strip()
            if len(text) > MAX_TEXT:
                problems.append(f"{where}: text is longer than {MAX_TEXT} characters")
            # Texts the parser reads alike ("pizza, cheap" and "pizza cheap") are one query.
            folded = normalize(api_text(text))
            if folded in texts:
                problems.append(f"{where}: same text as {texts[folded]}")
            else:
                texts[folded] = where
        city = row.get("city")
        if not isinstance(city, str) or city not in cities:
            problems.append(
                f"{where}: unknown city {city!r}; supported: {', '.join(sorted(cities))}"
            )
        intents = row.get("intents")
        if not isinstance(intents, list) or not intents:
            problems.append(f"{where}: intents must be a non-empty list of {', '.join(INTENTS)}")
            intents = []
        for intent in intents:
            if intent not in INTENTS:
                problems.append(f"{where}: unknown intent {intent!r}")
        split = row.get("split")
        if not isinstance(split, str) or split not in SPLITS:
            problems.append(f"{where}: split must be dev or test, not {split!r}")
        location = _location(row.get("user_location"), problems, where)
        if location and isinstance(city, str) and city in cities and not _around(city, *location):
            problems.append(
                f"{where}: user_location {location[0]}, {location[1]} is not around {city} "
                "(lat and lon swapped?); the API would rank from there"
            )
        near = next((p for p in near_me if f" {p} " in f" {normalize(text)} "), None)
        if row.get("user_location") is None and near:
            problems.append(f"{where}: says {near!r}, so it needs a user_location")
        queries.append(
            Query(
                id=str(qid),
                text=text,
                city=str(city),
                intents=tuple(dict.fromkeys(str(i) for i in intents)),
                split=str(split),
                user_location=location,
            )
        )
    return queries


def load_queries(path: Path, split_sizes: dict[str, int] = SPLIT_SIZES) -> list[Query]:
    problems: list[str] = []
    raw = read_yaml(path, QuerySetError)
    queries = _parse(raw, problems)
    counts = Counter(q.split for q in queries)
    for split, size in split_sizes.items():
        if counts[split] != size:
            problems.append(f"{split} has {counts[split]} queries; it needs {size}")
    if problems:
        raise QuerySetError("\n".join(problems))
    return queries


def intent_counts(queries: list[Query]) -> dict[str, dict[str, int]]:
    """intent -> split -> number of queries carrying that intent."""
    out = {intent: dict.fromkeys(SPLITS, 0) for intent in INTENTS}
    for q in queries:
        for intent in q.intents:
            out[intent][q.split] += 1
    return out


def _digest(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def freeze(path: Path, lock: Path, split_sizes: dict[str, int] = SPLIT_SIZES) -> str:
    """Check the set, then write the sha256 of the file's bytes to lock (through a temp
    file and a rename, so a failed write never leaves half a lock)."""
    load_queries(path, split_sizes)
    digest = _digest(path)
    tmp = lock.with_name(lock.name + ".tmp")
    try:
        tmp.write_text(digest + "\n", encoding="utf-8")
        tmp.replace(lock)
    except OSError as exc:
        tmp.unlink(missing_ok=True)
        raise QuerySetError(f"can't write {lock}: {exc.strerror}") from None
    return digest


def load_frozen(path: Path, lock: Path, split_sizes: dict[str, int] = SPLIT_SIZES) -> list[Query]:
    if not lock.exists():
        raise QuerySetError(
            f"{path} is not frozen yet; run `engine eval queries check`, then "
            "`engine eval queries freeze`"
        )
    if lock.read_text(encoding="utf-8").strip() != _digest(path):
        raise QuerySetError(
            f"{path} changed after it was frozen ({lock}). Undo the edit, or, if the change "
            "is intended and no test-split numbers were reported yet, run "
            "`engine eval queries freeze` again"
        )
    return load_queries(path, split_sizes)
