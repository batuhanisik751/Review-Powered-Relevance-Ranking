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
