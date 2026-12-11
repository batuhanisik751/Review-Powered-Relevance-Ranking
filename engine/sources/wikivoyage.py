"""Wikivoyage: eat and drink listings with descriptions (docs/DATA_SOURCES.md section 3)."""

from __future__ import annotations

import gzip
import json
import os
import time
import urllib.parse
import urllib.request
from collections import Counter
from collections.abc import Iterator
from datetime import UTC, date, datetime
from pathlib import Path

import mwparserfromhell

from engine.config import ConfigError
from engine.sources.base import City, RawPlace, RawText, in_bbox, load_city
from engine.sources.http import urlopen_retrying, user_agent

API = "https://en.wikivoyage.org/w/api.php"
ARTICLE = "https://en.wikivoyage.org/wiki/"
PAGES_FILE = "pages.json"
KINDS = ("eat", "drink")
TITLES_PER_REQUEST = 20
MAXLAG_RETRIES = 3


def article_url(title: str) -> str:
    return ARTICLE + urllib.parse.quote(title.replace(" ", "_"), safe="/(),-")


def _api(params: dict[str, str]) -> dict:
    """One API request, following API:Etiquette (gzip, maxlag, serial requests)."""
    query = urllib.parse.urlencode(
        {**params, "format": "json", "formatversion": "2", "maxlag": "5"}
    )
    request = urllib.request.Request(
        f"{API}?{query}", headers={"User-Agent": user_agent(), "Accept-Encoding": "gzip"}
    )
    for _ in range(MAXLAG_RETRIES):
        with urlopen_retrying(request, timeout=60) as response:
            body = response.read()
            if response.headers.get("Content-Encoding") == "gzip":
                body = gzip.decompress(body)
            retry_after = response.headers.get("Retry-After")
        data = json.loads(body)
        error = data.get("error")
        if error and error.get("code") == "maxlag":
            time.sleep(int(retry_after or 5))
            continue
        if error:
            raise RuntimeError(f"Wikivoyage API error {error.get('code')}: {error.get('info')}")
        return data
    raise RuntimeError("Wikivoyage API kept reporting maxlag; try again later")


def _query_all(params: dict[str, str]) -> Iterator[dict]:
    """Yield every result batch, following the API's continue tokens."""
    cont: dict[str, str] = {}
    while True:
        data = _api({**params, **cont})
        yield data.get("query", {})
        if "continue" not in data:
            return
        cont = data["continue"]


def list_titles(page: str) -> list[str]:
    titles = [page]
    for batch in _query_all(
        {
            "action": "query",
            "list": "allpages",
            "apprefix": f"{page}/",
            "apnamespace": "0",
            "apfilterredir": "nonredirects",
            "aplimit": "max",
        }
    ):
        titles += [p["title"] for p in batch.get("allpages", [])]
    return titles


def fetch_pages(titles: list[str]) -> list[dict]:
    pages: dict[str, dict] = {}
    for start in range(0, len(titles), TITLES_PER_REQUEST):
        chunk = titles[start : start + TITLES_PER_REQUEST]
        for batch in _query_all(
            {
                "action": "query",
                "prop": "revisions",
                "rvprop": "ids|timestamp|content",
                "rvslots": "main",
                "titles": "|".join(chunk),
            }
        ):
            for page in batch.get("pages", []):
                if page.get("missing") or not page.get("revisions"):
                    continue
                revision = page["revisions"][0]
                pages[page["title"]] = {
                    "title": page["title"],
                    "revid": revision["revid"],
                    "timestamp": revision["timestamp"],
                    "wikitext": revision["slots"]["main"]["content"],
                }
    return [pages[t] for t in titles if t in pages]


def plain(value) -> str:
    """Wiki markup to plain text: links keep their label; templates and footnotes go."""
    code = mwparserfromhell.parse(str(value))
    for ref in code.filter_tags(recursive=False, matches=lambda tag: tag.tag.lower() == "ref"):
        code.remove(ref)
    text = code.strip_code(normalize=True, collapse=True)
    return " ".join(text.split())


def _number(value: str) -> float | None:
    try:
        return float(value)
    except ValueError:
        return None


def listings(wikitext: str) -> Iterator[tuple[str, dict[str, str]]]:
    """Yield (kind, params) for every eat or drink listing on a page."""
    for template in mwparserfromhell.parse(wikitext).filter_templates(recursive=True):
        name = template.name.strip().lower()
        params = {str(p.name).strip().lower(): plain(p.value) for p in template.params}
        if name in KINDS:
            yield name, params
        elif name == "listing" and params.get("type", "").lower() in KINDS:
            yield params["type"].lower(), params


class WikivoyageAdapter:
    id = "wikivoyage"

    def __init__(self) -> None:
        self.skipped: Counter[str] = Counter()

    def fetch(self, city: City, out_dir: Path) -> Path:
        if not os.environ.get("WIKIMEDIA_CONTACT", "").strip():
            raise ConfigError(
                "WIKIMEDIA_CONTACT is not set; Wikimedia's User-Agent policy needs a contact "
                "(see .env.example)"
            )
        if not city.wikivoyage_page:
            raise ConfigError(f"no wikivoyage_page for {city.slug!r} in config/cities.json")
        pages = fetch_pages(list_titles(city.wikivoyage_page))
        out_dir.mkdir(parents=True, exist_ok=True)
        (out_dir / PAGES_FILE).write_text(json.dumps(pages, ensure_ascii=False, indent=1) + "\n")
        manifest = {
            "source": self.id,
            "city": city.slug,
            "api": API,
            "pages": len(pages),
            "fetched_at": datetime.now(UTC).isoformat(timespec="seconds"),
        }
        (out_dir / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n")
        return out_dir

    def _records(self, raw: Path) -> list[dict]:
        """Every usable listing, with its id, page and coordinates (None if missing).

        Recounts self.skipped on each call, so places() and texts() don't add up twice.
        """
        self.skipped.clear()
        manifest = json.loads((raw / "manifest.json").read_text())
        city = load_city(manifest["city"])
        records = []
        for page in json.loads((raw / PAGES_FILE).read_text()):
            seen: Counter[str] = Counter()
            for kind, params in listings(page["wikitext"]):
                name = params.get("name", "")
                if not name:
                    self.skipped["no_name"] += 1
                    continue
                seen[name] += 1
                suffix = f" ({seen[name]})" if seen[name] > 1 else ""
                lat, lon = _number(params.get("lat", "")), _number(params.get("long", ""))
                if lat is None or lon is None:
                    if params.get("lat") or params.get("long"):
                        self.skipped["partial_coordinates"] += 1
                    lat = lon = None
                elif not in_bbox(city, lat, lon):
                    self.skipped["outside_bbox"] += 1
                    continue
                records.append(
                    {
                        "id": f"{page['title']}#{name}{suffix}",
                        "page": page,
                        "kind": kind,
                        "name": name,
                        "lat": lat,
                        "lon": lon,
                        "params": params,
                    }
                )
        return records

    def places(self, raw: Path) -> Iterator[RawPlace]:
        for record in self._records(raw):
            if record["lat"] is None:
                continue
            params, page = record["params"], record["page"]
            yield RawPlace(
                source_id=self.id,
                source_place_id=record["id"],
                name=record["name"],
                lat=record["lat"],
                lon=record["lon"],
                data_as_of=date.fromisoformat(page["timestamp"][:10]),
                categories=[record["kind"]],
                address=params.get("address") or None,
                website=params.get("url") or None,
                phone=params.get("phone") or None,
                extra={
                    "article": article_url(page["title"]),
                    "revid": page["revid"],
                    **{k: params[k] for k in ("hours", "price", "wikidata") if params.get(k)},
                },
            )

    def texts(self, raw: Path) -> Iterator[RawText]:
        for record in self._records(raw):
            content = record["params"].get("content", "")
            if not content:
                continue
            yield RawText(
                source_id=self.id,
                source_place_id=record["id"],
                kind="description",
                text=content,
                name=record["name"],
                address=record["params"].get("address") or None,
            )
