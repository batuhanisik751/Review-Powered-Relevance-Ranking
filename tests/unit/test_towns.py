import json

from engine.ingest.towns import load_towns, town_at

CENTER = (42.3588336, -71.0578303)

ALPHA = {
    "name": "Alphaville",
    "osm": "relation/200",
    "polygons": [
        {
            "outer": [
                [-71.07, 42.35],
                [-71.05, 42.35],
                [-71.05, 42.37],
                [-71.07, 42.37],
                [-71.07, 42.35],
            ],
            "inner": [
                [
                    [-71.062, 42.358],
                    [-71.058, 42.358],
                    [-71.058, 42.362],
                    [-71.062, 42.362],
                    [-71.062, 42.358],
                ]
            ],
        }
    ],
}
BETA = {
    "name": "Betatown",
    "osm": "way/102",
    "polygons": [
        {"outer": [[-71.05, 42.35], [-71.03, 42.35], [-71.03, 42.37], [-71.05, 42.37]], "inner": []}
    ],
}


def write(tmp_path, towns):
    (tmp_path / "towns.json").write_text(json.dumps(towns))
    return tmp_path


def test_town_at_finds_the_town_around_a_point(tmp_path):
    towns = load_towns(write(tmp_path, [ALPHA, BETA]))
    assert town_at(towns, 42.355, -71.065) == "Alphaville"
    assert town_at(towns, 42.355, -71.04) == "Betatown"  # an open ring still closes
    assert town_at(towns, 42.36, -71.06) is None  # in Alphaville's hole
    assert town_at(towns, 42.40, -71.06) is None  # in no town


def test_no_towns_file_means_no_towns(tmp_path):
    assert load_towns(tmp_path) == []
    assert town_at([], *CENTER) is None
