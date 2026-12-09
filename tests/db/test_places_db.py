from engine.eval.places import alias_map, place_cards


def test_alias_map_covers_every_member(seeded):
    aliases = alias_map(seeded)
    assert aliases["overture:seed-cafe"] == "overture:seed-cafe"
    assert len(aliases) >= 7
    assert set(aliases.values()) <= set(aliases)


def test_cards_from_seed(seeded):
    key = "wikivoyage:Test/Page#Lantern Room"
    cards = place_cards(seeded, [key, "overture:seed-cafe", "osm:node/404"], "whiskey cocktail bar")
    lantern = cards[key]
    assert lantern.name == "Lantern Room"
    assert "whiskey" in lantern.snippet
    assert lantern.osm_url.startswith(
        "https://www.openstreetmap.org/?mlat=42.372308&mlon=-71.05783"
    )
    cafe = cards["overture:seed-cafe"]
    assert cafe.attributes == ["outdoor_seating", "wifi"]
    assert cafe.categories == ["cafe"]
    assert "osm:node/404" not in cards


def test_osm_url_rounds_coordinates():
    from engine.eval.places import osm_url

    assert osm_url(42.34945297241211, -71.14974212646484) == (
        "https://www.openstreetmap.org/?mlat=42.349453&mlon=-71.149742#map=19/42.349453/-71.149742"
    )


def test_place_names(seeded):
    from engine.eval.places import place_names

    names = place_names(seeded, ["overture:seed-cafe", "osm:node/404"])
    assert names == {"overture:seed-cafe": "Corner Byte Cafe"}


def test_a_version_that_doesnt_exist_is_refused(seeded):
    # Review finding: --index-version 999 looked like an empty pool.
    import pytest

    from engine.eval.systems import EvalSetupError

    with pytest.raises(EvalSetupError, match="index version 999 doesn't exist"):
        alias_map(seeded, 999)
