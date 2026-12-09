import json
import struct
from pathlib import Path

from engine.gazetteer import build_gazetteer, localities, neighborhoods, normalize, read_dbf
from engine.sources.base import load_city

FIXTURES = Path(__file__).parents[1] / "fixtures"
SAMPLE = FIXTURES / "naturalearth" / "sample.dbf"
PAGES = json.loads((FIXTURES / "wikivoyage" / "pages.json").read_text())
BOSTON = load_city("boston")


def build(local=None):
    rows = list(read_dbf(SAMPLE))
    return build_gazetteer(rows, PAGES, {"boston": local or []}, [BOSTON], 5)


def test_read_dbf_fixture():
    rows = list(read_dbf(SAMPLE))
    (count,) = struct.unpack("<I", SAMPLE.read_bytes()[4:8])
    assert len(rows) == count == 24
    assert rows[0]["name"] == "Colonia del Sacramento"
    assert rows[-1]["name"] == "São Paulo"  # UTF-8 from the .cpg file
    assert {"name", "nameascii", "adm1name", "adm0name", "latitude", "longitude"} <= set(rows[0])


def test_outside_excludes_supported_city():
    rows = {r["name"]: r for r in read_dbf(SAMPLE)}
    assert rows["Boston"]["adm1name"] == "Massachusetts"  # the fixture's Boston is ours
    outside = set(build()["outside"])
    assert "boston" not in outside
    assert "massachusetts" not in outside  # its state contains Boston
    assert {"chicago", "seattle", "worcester"} <= outside


def test_neighborhoods_from_wikivoyage_titles():
    assert neighborhoods(PAGES, BOSTON) == ["fixture edge cases", "roxbury", "south boston"]
    assert build()["cities"]["boston"]["neighborhoods"] == neighborhoods(PAGES, BOSTON)
    combined = [{"title": "Boston/Back Bay-Beacon Hill"}, {"title": "Cambridge/Harvard"}]
    assert neighborhoods(combined, BOSTON) == ["back bay", "back bay beacon hill", "beacon hill"]


def test_localities_need_three_places():
    local = [("A", "Cambridge"), ("B", "cambridge"), ("C", "Cambridge"), ("D", "Somerville")]
    assert localities(local, {"boston"}) == ["cambridge"]
    data = build(local)
    assert data["cities"]["boston"]["localities"] == ["cambridge"]
    assert "cambridge" not in data["outside"]  # a nearby town, not "outside Boston"


def test_names_used_locally_are_dropped():
    assert "paris" in build()["outside"]
    local = [("Paris Creperie", None), ("Cafe de Paris", None)]
    assert "paris" not in build(local)["outside"]
    assert "paris" in build(local[:1])["outside"]  # one use is not enough


def test_names_are_normalized():
    assert normalize("Café & Bar's, São Paulo") == "cafe and bars sao paulo"
    assert normalize("  Back Bay/Beacon Hill ") == "back bay beacon hill"
    assert normalize("L’Ariana") == "lariana"
