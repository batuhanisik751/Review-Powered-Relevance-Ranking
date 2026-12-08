from datetime import date
from pathlib import Path

import pytest

from engine.sources.overture import OvertureAdapter, release_date

FIXTURE = Path(__file__).parents[1] / "fixtures" / "overture"


@pytest.fixture
def adapter_and_places():
    adapter = OvertureAdapter()
    return adapter, {p.source_place_id: p for p in adapter.places(FIXTURE)}


def test_overture_maps_fields(adapter_and_places):
    _, places = adapter_and_places
    sushi = places["01f599d2-8bfb-4162-8e53-1b6e103c8e99"]
    assert sushi.source_id == "overture"
    assert sushi.name == "Le's Sushi Bar and Restaurant"
    assert sushi.categories == ["sushi_restaurant", "restaurant"]
    assert sushi.address == "425 Cambridge St, Cambridge"
    assert sushi.city == "Cambridge"
    assert sushi.website == "https://lesushi425.com/"
    assert sushi.phone == "+16179452305"
    assert sushi.lat == pytest.approx(42.371607, abs=1e-6)
    assert sushi.lon == pytest.approx(-71.083199, abs=1e-6)
    assert sushi.data_as_of == date(2026, 11, 18)
    assert sushi.rating is None
    assert sushi.extra["hierarchy"][0] == "food_and_drink"


def test_overture_skips_unusable_records(adapter_and_places):
    adapter, places = adapter_and_places
    # Counted independently with DuckDB when the fixture was cut.
    assert adapter.skipped == {"permanently_closed": 5, "low_confidence": 1, "no_name": 1}
    assert len(places) == 42
    assert all(p.name for p in places.values())


def test_release_date():
    assert release_date("2026-11-18.0") == date(2026, 11, 18)


def test_overture_has_no_free_text():
    assert list(OvertureAdapter().texts(FIXTURE)) == []


def test_overture_skips_rows_without_coordinates(tmp_path):
    import shutil

    import duckdb

    shutil.copy(FIXTURE / "manifest.json", tmp_path / "manifest.json")
    duckdb.execute(
        "COPY (SELECT * REPLACE (CASE WHEN id = ? THEN NULL ELSE lat END AS lat) "
        "FROM read_parquet(?)) TO ? (FORMAT parquet)",
        [
            "01f599d2-8bfb-4162-8e53-1b6e103c8e99",
            str(FIXTURE / "places.parquet"),
            str(tmp_path / "places.parquet"),
        ],
    )
    adapter = OvertureAdapter()
    places = list(adapter.places(tmp_path))
    assert len(places) == 41
    assert adapter.skipped["no_location"] == 1
