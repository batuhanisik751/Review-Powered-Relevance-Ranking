import math
from collections import Counter
from datetime import date

from engine.ingest.merge import distance_m, merge, normalize_name
from engine.sources.base import RawPlace, RawText

# Meters per degree near Boston, for placing test points at known distances.
M_PER_DEG_LAT = 111_132
M_PER_DEG_LON = 111_320 * math.cos(math.radians(42.35))


def place(source, pid, name, north_m=0.0, east_m=0.0, **kw):
    return RawPlace(
        source_id=source,
        source_place_id=pid,
        name=name,
        lat=42.35 + north_m / M_PER_DEG_LAT,
        lon=-71.06 + east_m / M_PER_DEG_LON,
        data_as_of=date(2026, 12, 8),
        **kw,
    )


def text(pid, words, name=None, source="wikivoyage"):
    return RawText(source_id=source, source_place_id=pid, kind="description", text=words, name=name)


def test_normalize_name():
    assert normalize_name("The Bell in Hand") == "bell in hand"
    assert normalize_name("Tatte Bakery & Café") == "tatte bakery and cafe"
    assert normalize_name("Peet’s Coffee") == "peet coffee"
    assert normalize_name("J.P. Licks") == "j p lick"
    assert normalize_name("Otto's Pizza") == normalize_name("Ottos Pizza") == "otto pizza"
    assert normalize_name("The") == "the"
    assert normalize_name("Monica\u2018s") == normalize_name("Monica's") == "monica"
    assert normalize_name("Theater Cafe") == "theater cafe"


def test_same_cafe_from_two_sources_merges():
    overture = place(
        "overture", "o1", "Tatte Bakery & Cafe", categories=["cafe", "bakery"], address="1 A St"
    )
    osm = place(
        "osm",
        "node/1",
        "Tatte Bakery and Café",
        north_m=20,
        categories=["cafe"],
        attributes={"wifi": True, "outdoor_seating": False},
    )
    wiki = place("wikivoyage", "Boston/Downtown#Tatte", "Tatte", east_m=30, categories=["eat"])
    assert 19 < distance_m(overture, osm) < 21

    stats = Counter()
    merged = merge([wiki, osm, overture], [text("Boston/Downtown#Tatte", "Good pastries.")], stats)

    assert len(merged) == 1
    cafe = merged[0]
    assert cafe.key == "overture:o1"
    assert cafe.primary is overture
    assert [m.source_id for m in cafe.members] == ["overture", "osm", "wikivoyage"]
    assert cafe.categories == ["cafe", "bakery", "eat"]
    assert cafe.attributes == {"wifi": True, "outdoor_seating": False}
    assert [t.text for t in cafe.texts] == ["Good pastries."]
    assert stats["merged_osm"] == 1 and stats["merged_wikivoyage"] == 1


def test_same_chain_far_apart_stays_separate():
    a = place("overture", "o1", "Dunkin'")
    b = place("overture", "o2", "Dunkin'", east_m=400)
    osm_near_b = place("osm", "node/9", "Dunkin", east_m=410)
    osm_far = place("osm", "node/8", "Dunkin'", north_m=400)

    merged = {m.key: m for m in merge([a, b, osm_near_b, osm_far], [])}

    assert len(merged) == 3
    assert [m.source_place_id for m in merged["overture:o1"].members] == ["o1"]
    assert [m.source_place_id for m in merged["overture:o2"].members] == ["o2", "node/9"]
    assert "osm:node/8" in merged


def test_different_names_close_together_stay_separate():
    merged = merge(
        [place("overture", "o1", "Flour Bakery"), place("osm", "node/1", "Row 34", north_m=10)],
        [],
    )
    assert len(merged) == 2


def test_shared_generic_words_dont_merge():
    # Real pair from the 2026-12-08 snapshots: 85.7 on the whole names.
    pairs = [
        ("Emmi Bakery and Cafe", "Sorelle Bakery and Café"),
        ("Za Restaurant", "Commonwealth Restaurant And Market"),
        ("Montecristo Mexican Grill", "Montenegro Mexican Grill"),
        ("Simpli Bar & Bites", "Oda Bar and Bites"),
        ("Nero Cafe", "Nero Pizza Bar"),
    ]
    for a, b in pairs:
        merged = merge([place("overture", "o1", a), place("wikivoyage", "W#b", b, north_m=10)], [])
        assert len(merged) == 2, (a, b)


def test_name_variants_still_merge():
    pairs = [
        ("Chipotle Mexican Grill", "Chipotle"),
        ("Grassroots Cafe", "Grass Roots Cafe"),
        ("Dunkin Donuts", "Dunkin'"),
        ("Harp and Bard", "Harp + Bard Restaurant & Bar"),
        ("Pollos A La Brasa Beto's", "Beto's Pollos a la Brasa"),
        ("Pizza Restaurant", "The Pizza Restaurant"),
        # Real pairs from the 2026-12-08 snapshots:
        ("Sidney's Grille", "Sydney's Grille"),
        ("Mu Lan Taiwanese Restaurant", "Mulan Taiwanese Restaurant"),
        ("Boston Burger Company", "Boston Burger Co"),
        ("Cafe Sushi", "Cafe Sushi Shoten"),
        ("Bar 'Cino", "Bar'Cino"),
        ("Romanzza Pizzeria", "Romanza Pizzaria"),
    ]
    for a, b in pairs:
        merged = merge([place("overture", "o1", a), place("osm", "node/1", b, north_m=10)], [])
        assert len(merged) == 1, (a, b)


def test_each_place_joins_its_closest_match():
    # Two OSM objects for one restaurant (a node and an outline): the nearer joins,
    # the other stays its own place rather than both piling onto one group.
    overture = place("overture", "o1", "Row 34")
    far = place("osm", "way/2", "Row 34", north_m=40)
    near = place("osm", "node/1", "Row 34", north_m=10)
    merged = {m.key: m for m in merge([far, overture, near], [])}
    assert [m.source_place_id for m in merged["overture:o1"].members] == ["o1", "node/1"]
    assert "osm:way/2" in merged


def test_higher_priority_attribute_wins():
    overture = place("overture", "o1", "Cafe Polonia", attributes={"wifi": False})
    osm = place("osm", "node/1", "Cafe Polonia", attributes={"wifi": True, "vegan": True})
    (merged,) = merge([osm, overture], [])
    assert merged.attributes == {"wifi": False, "vegan": True}


def test_text_without_coords_attaches_only_when_unique():
    druid = place("osm", "node/1", "Druid")
    starbucks_a = place("overture", "o1", "Starbucks")
    starbucks_b = place("overture", "o2", "Starbucks", east_m=800)
    stats = Counter()
    merged = merge(
        [druid, starbucks_a, starbucks_b],
        [
            text("Boston/Cambridge#The Druid", "Irish pub.", name="The Druid"),
            text("Boston/Downtown#Starbucks", "Coffee.", name="Starbucks"),
            text("Boston/Downtown#Nowhere", "Gone.", name="Nowhere Bar"),
        ],
        stats,
    )
    by_key = {m.key: m for m in merged}
    assert [t.text for t in by_key["osm:node/1"].texts] == ["Irish pub."]
    assert by_key["overture:o1"].texts == [] and by_key["overture:o2"].texts == []
    assert stats["texts_matched_by_name"] == 1
    assert stats["texts_ambiguous"] == 1
    assert stats["texts_unmatched"] == 1
