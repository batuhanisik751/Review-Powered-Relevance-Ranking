import pytest

from engine.config import ConfigError, load_json_config
from engine.sources.base import in_bbox, load_city


def test_load_city_boston():
    boston = load_city("boston")
    assert boston.name == "Boston"
    assert in_bbox(boston, *boston.center)


def test_unknown_city_is_a_clear_error():
    with pytest.raises(ConfigError, match="unknown city 'atlantis'"):
        load_city("atlantis")


def test_in_bbox():
    boston = load_city("boston")
    min_lon, min_lat, max_lon, max_lat = boston.bbox
    assert in_bbox(boston, min_lat, min_lon)
    assert not in_bbox(boston, max_lat + 0.01, max_lon)
    assert not in_bbox(boston, min_lat, min_lon - 0.01)


def test_models_config_matches_schema_dim():
    # db/migrations/0001_init.sql declares embedding vector(384).
    models = load_json_config("models")
    assert {m["dim"] for m in models["models"]} == {384}
    assert models["default"] in {m["key"] for m in models["models"]}


def test_sources_config_has_every_source():
    ids = {s["id"] for s in load_json_config("sources")["sources"]}
    assert ids == {"overture", "osm", "wikivoyage"}


def test_load_city_reads_the_state_names_and_town_level():
    boston = load_city("boston")
    assert boston.region_words == ("Massachusetts", "MA", "Mass.")
    assert boston.town_admin_level == "8"


def test_fix_mojibake_repairs_utf8_read_as_cp1252():
    from engine.sources.base import fix_mojibake

    # Both seen in the Overture 2026-11-18 release.
    assert fix_mojibake("Lily's COFFEE & CAFÃ‰") == "Lily's COFFEE & CAFÉ"
    assert fix_mojibake("Forbes Family CafÃ©") == "Forbes Family Café"
    for fine in ("Café Nero", "CAFÉ", "Bánh Mì Ông Cọp", "Â la carte", "臺灣小吃", ""):
        assert fix_mojibake(fine) == fine


def test_is_latin():
    from engine.sources.base import is_latin

    assert is_latin("Boston") and is_latin("Brighton-Allston 2") and is_latin("Peñasco")
    assert not is_latin("Бостон") and not is_latin("波士頓")
