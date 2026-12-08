import json
import urllib.request
from datetime import date
from pathlib import Path

import pytest

from engine.config import ConfigError
from engine.sources import wikivoyage
from engine.sources.base import load_city
from engine.sources.wikivoyage import WikivoyageAdapter, article_url, plain

FIXTURE = Path(__file__).parents[1] / "fixtures" / "wikivoyage"
EDGE = "Boston/Fixture edge cases"


def test_wikivoyage_parses_eat_and_drink_listings():
    adapter = WikivoyageAdapter()
    places = {p.source_place_id: p for p in adapter.places(FIXTURE)}
    assert len(places) == 43

    flour = places["Boston/South Boston#Flour Bakery"]
    assert flour.source_id == "wikivoyage"
    assert flour.name == "Flour Bakery"
    assert (flour.lat, flour.lon) == (42.351271, -71.048783)
    assert flour.address == "12 Farnsworth St"
    assert flour.website == "http://flourbakery.com/location/fort-point-0"
    assert flour.categories == ["eat"]
    assert flour.data_as_of == date(2026, 10, 19)
    assert flour.extra["article"] == "https://en.wikivoyage.org/wiki/Boston/South_Boston"
    assert flour.extra["revid"] == 5395678

    assert places["Boston/South Boston#Drink"].categories == ["drink"]
    # {{listing|type=eat}} counts as an eat listing; {{see}} doesn't.
    assert places[f"{EDGE}#Typed Listing Diner"].categories == ["eat"]
    assert not any("Not Food Museum" in key for key in places)
    # The same name twice on one page gets a stable second id.
    assert f"{EDGE}#Twice Cafe (2)" in places

    texts = {t.source_place_id: t for t in adapter.texts(FIXTURE)}
    assert len(texts) == 37
    shack = texts["Boston/South Boston#Shake Shack"]
    assert shack.kind == "description"
    assert shack.name == "Shake Shack"
    assert shack.address == "77 Seaport Blvd"
    assert shack.text.startswith("Everybody loves Shake Shack.")


def test_wikivoyage_strips_markup():
    texts = {t.source_place_id: t for t in WikivoyageAdapter().texts(FIXTURE)}
    grill = texts[f"{EDGE}#Marked Up Grill"]
    assert grill.name == "Marked Up Grill"
    assert grill.text == "Bold claim, a North End link, a template, a note & an entity."
    assert plain("[[Fenway Park]] and '''[[Boston/Fenway|the Fens]]'''") == (
        "Fenway Park and the Fens"
    )


def test_wikivoyage_skips_unusable_records():
    adapter = WikivoyageAdapter()
    places = {p.source_place_id for p in adapter.places(FIXTURE)}
    assert adapter.skipped == {"no_name": 1, "partial_coordinates": 1, "outside_bbox": 1}
    assert not any("Far Away Bistro" in key for key in places)
    # A listing without full coordinates is never a place, but its text is kept
    # with the name and address, for matching to a place from another source.
    assert f"{EDGE}#Half Coordinates" not in places
    assert "Boston/South Boston#Reign Drink Lab" not in places
    texts = {t.source_place_id: t for t in adapter.texts(FIXTURE)}
    reign = texts["Boston/South Boston#Reign Drink Lab"]
    assert reign.address == "54 Old Colony Ave"
    assert f"{EDGE}#Half Coordinates" in texts
    # Counted once per call, not added up across places() and texts().
    assert adapter.skipped == {"no_name": 1, "partial_coordinates": 1, "outside_bbox": 1}


def test_fetch_requires_contact(monkeypatch, tmp_path):
    monkeypatch.delenv("WIKIMEDIA_CONTACT", raising=False)

    def no_requests(*args, **kwargs):
        raise AssertionError("made a request without a contact")

    monkeypatch.setattr(urllib.request, "urlopen", no_requests)
    with pytest.raises(ConfigError, match="WIKIMEDIA_CONTACT"):
        WikivoyageAdapter().fetch(load_city("boston"), tmp_path)


def test_fetch_lists_subpages_and_follows_continue(monkeypatch, tmp_path):
    monkeypatch.setenv("WIKIMEDIA_CONTACT", "https://example.org/project")
    calls = []

    def fake_api(params):
        calls.append(params)
        if params.get("list") == "allpages":
            assert params["apprefix"] == "Boston/"
            assert params["apfilterredir"] == "nonredirects"
            if "apcontinue" not in params:
                return {
                    "continue": {"apcontinue": "Boston/S", "continue": "-||"},
                    "query": {"allpages": [{"title": "Boston/North End"}]},
                }
            return {"query": {"allpages": [{"title": "Boston/South End"}]}}
        assert params["titles"] == "Boston|Boston/North End|Boston/South End"
        page = lambda title, revid: {  # noqa: E731
            "title": title,
            "revisions": [
                {
                    "revid": revid,
                    "timestamp": "2026-12-01T00:00:00Z",
                    "slots": {"main": {"content": f"text of {title}"}},
                }
            ],
        }
        return {
            "query": {
                "pages": [
                    page("Boston/South End", 3),
                    page("Boston", 1),
                    {"title": "Boston/North End", "missing": True},
                ]
            }
        }

    monkeypatch.setattr(wikivoyage, "_api", fake_api)
    out = WikivoyageAdapter().fetch(load_city("boston"), tmp_path / "raw")
    pages = json.loads((out / "pages.json").read_text())
    assert [p["title"] for p in pages] == ["Boston", "Boston/South End"]
    assert pages[1] == {
        "title": "Boston/South End",
        "revid": 3,
        "timestamp": "2026-12-01T00:00:00Z",
        "wikitext": "text of Boston/South End",
    }
    assert json.loads((out / "manifest.json").read_text())["pages"] == 2
    assert len(calls) == 3


def test_api_retries_on_maxlag(monkeypatch):
    monkeypatch.setenv("WIKIMEDIA_CONTACT", "https://example.org/project")
    replies = [
        ({"error": {"code": "maxlag", "info": "Waiting"}}, {"Retry-After": "0"}),
        ({"query": {"ok": True}}, {}),
    ]
    seen_headers, seen_urls = [], []

    class Reply:
        def __init__(self, body, headers):
            self.body, self.headers = json.dumps(body).encode(), headers

        def read(self):
            return self.body

        def __enter__(self):
            return self

        def __exit__(self, *exc):
            return False

    def fake_urlopen(request, timeout):
        seen_headers.append(dict(request.header_items()))
        seen_urls.append(request.full_url)
        return Reply(*replies.pop(0))

    monkeypatch.setattr(urllib.request, "urlopen", fake_urlopen)
    assert wikivoyage._api({"action": "query"}) == {"query": {"ok": True}}
    assert len(seen_headers) == 2
    assert seen_headers[0]["User-agent"].endswith("(https://example.org/project)")
    assert seen_headers[0]["Accept-encoding"] == "gzip"
    assert "maxlag=5" in seen_urls[0] and "formatversion=2" in seen_urls[0]


def test_article_url():
    assert article_url("Boston/Back Bay-Beacon Hill") == (
        "https://en.wikivoyage.org/wiki/Boston/Back_Bay-Beacon_Hill"
    )
