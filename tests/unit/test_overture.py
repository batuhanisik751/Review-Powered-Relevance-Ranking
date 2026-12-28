from datetime import date
from pathlib import Path

import pytest

from engine.sources.overture import OvertureAdapter, release_date, unconfirmed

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
    assert adapter.skipped == {
        "permanently_closed": 5,
        "low_confidence": 1,
        "unconfirmed": 1,
        "no_name": 1,
    }
    assert len(places) == 41
    assert all(p.name for p in places.values())


def test_overture_leaves_out_a_place_only_foursquare_lists_without_a_status(adapter_and_places):
    _, places = adapter_and_places
    assert "00785a83-3d07-4cf4-982b-2b411e3601a8" not in places  # no status, confidence 0.77
    # Foursquare alone too, but Overture's own signals say it's open.
    assert "36bfbea0-4d8b-4918-b82c-34a8d812caed" in places


@pytest.mark.parametrize(
    ("status", "datasets", "expected"),
    [
        (None, ["Overture", "Foursquare"], True),
        (None, ["Foursquare"], True),
        (None, ["Overture", "Overture-signals", "Foursquare"], True),
        ("open", ["Overture", "Foursquare"], False),
        ("temporarily_closed", ["Overture", "Foursquare"], False),
        (None, ["Overture", "Foursquare", "meta"], False),  # another provider lists it too
        (None, ["Overture", "meta"], False),
        (None, ["Overture"], False),
        (None, [], False),
    ],
)
def test_unconfirmed(status, datasets, expected):
    row = {"operating_status": status, "sources": [{"dataset": d} for d in datasets]}
    assert unconfirmed(row) is expected


def test_a_row_without_sources_is_not_unconfirmed():
    assert unconfirmed({"operating_status": None, "sources": None}) is False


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
    assert len(places) == 40
    assert adapter.skipped["no_location"] == 1


STATE = ("Massachusetts", "MA", "Mass.")


@pytest.mark.parametrize(
    ("freeform", "locality", "postcode", "expected"),
    [
        # Each freeform is from the Overture 2026-11-18 release.
        ("425 Cambridge St", "Cambridge", None, ("425 Cambridge St, Cambridge", "Cambridge")),
        (
            "97 Charles Street, Boston, MA, 02114",
            None,
            None,
            ("97 Charles Street, Boston", "Boston"),
        ),
        (
            "100 CambridgeSide PL, Cambridge MA 02141, Massachusetts, MA 02141",
            None,
            None,
            ("100 CambridgeSide PL, Cambridge", "Cambridge"),
        ),
        (
            "700 Atlantic Ave, Boston, MA, Boston, 02110, Boston, MA 2110, USA",
            None,
            None,
            ("700 Atlantic Ave, Boston", "Boston"),
        ),
        (
            "14 Harvard St, Brookline, MA 02445, United States",
            "Brookline",
            "02445",
            ("14 Harvard St, Brookline", "Brookline"),
        ),
        (
            "Atlantic Ave, 700 Unit Kiosk 2, Boston, Massachusetts, 02110",
            None,
            None,
            ("Atlantic Ave, 700 Unit Kiosk 2, Boston", "Boston"),
        ),
        ("150 Huntington Ave #02115", "Boston", "02115", ("150 Huntington Ave, Boston", "Boston")),
        # Route 9 is a road, not the state.
        (
            "Massachusetts 9, Newton, MA 02467",
            "Newton",
            "02467",
            ("Massachusetts 9, Newton", "Newton"),
        ),
        (
            "292 Massachusetts Ave, Cambridge, MA 02139",
            "Cambridge",
            "02118",
            ("292 Massachusetts Ave, Cambridge", "Cambridge"),
        ),
        # A locality in another script gives way to the town in the freeform text.
        (
            "88 Sleeper St, Boston, MA 02210, United States",
            "Бостон",
            "02210",
            ("88 Sleeper St, Boston", "Boston"),
        ),
        # A postal name that isn't the locality stays in the street part.
        (
            "Westview St, Dorchester Center, MA 02124, United States",
            "Boston",
            "02124",
            ("Westview St, Dorchester Center, Boston", "Boston"),
        ),
        (
            "The Port Electric, 523 Massachusetts Ave",
            "Cambridge",
            None,
            ("The Port Electric, 523 Massachusetts Ave, Cambridge", "Cambridge"),
        ),
        (
            "100 Main St, Suite 1000, Boston, MA 02110",
            None,
            None,
            ("100 Main St, Suite 1000, Boston", "Boston"),
        ),
        (None, "Boston", None, ("Boston", "Boston")),
        (None, None, None, (None, None)),
    ],
)
def test_clean_address(freeform, locality, postcode, expected):
    from engine.sources.overture import clean_address

    assert clean_address(freeform, locality, postcode, STATE) == expected
