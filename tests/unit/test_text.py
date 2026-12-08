import random
from datetime import date

from engine.config import load_json_config
from engine.index.text import chunk_text, profile_text
from engine.ingest.merge import MergedPlace
from engine.sources.base import RawPlace


def words(text: str) -> int:
    return len(text.split())


def raw(source, pid, name, **kw):
    return RawPlace(
        source_id=source,
        source_place_id=pid,
        name=name,
        lat=42.35,
        lon=-71.06,
        data_as_of=date(2026, 12, 8),
        **kw,
    )


def test_profile_text_mentions_attributes():
    overture = raw("overture", "o1", "J.P. Licks", address="352 Centre St, Boston")
    osm = raw("osm", "node/1", "J.P. Licks")
    wiki = raw("wikivoyage", "Boston/Jamaica Plain-Mission Hill#J.P. Licks", "J.P. Licks")
    place = MergedPlace(
        key="overture:o1",
        primary=overture,
        members=[overture, osm, wiki],
        categories=["ice_cream_shop", "dessert_shop", "eat"],
        attributes={"vegan": True, "wifi": False, "wheelchair": "limited", "outdoor_seating": True},
    )
    text = profile_text(place, load_json_config("attributes"))
    assert text == (
        "J.P. Licks. Ice cream shop, dessert shop, place to eat. "
        "Vegan options, outdoor seating, limited wheelchair access. "
        "352 Centre St, Boston, Jamaica Plain-Mission Hill."
    )
    assert "wifi" not in text  # wifi: False has no words


def test_profile_text_with_only_a_name():
    place = MergedPlace(key="osm:node/2", primary=raw("osm", "node/2", "Bakey"), members=[])
    assert profile_text(place, load_json_config("attributes")) == "Bakey."


def test_long_text_is_chunked_not_truncated():
    rng = random.Random(4)
    vocab = ["clam", "chowder", "lobster", "roll", "espresso", "cannoli", "harbor", "view"]
    sentences = []
    while sum(map(words, sentences)) < 3000:
        n = rng.randint(3, 40)
        sentences.append(" ".join(rng.choice(vocab) for _ in range(n)) + ".")
    sentences.append(" ".join(["unbroken"] * 120))  # one sentence longer than a chunk
    text = " ".join(sentences)

    chunks = chunk_text(text, words, max_tokens=50)

    assert len(chunks) > 60
    assert all(words(c) <= 50 for c in chunks)
    assert " ".join(chunks).split() == text.split()


def test_chunks_break_at_sentence_ends():
    text = "First one is here. Second one follows! Third ends it?"
    assert chunk_text(text, words, max_tokens=7) == [
        "First one is here. Second one follows!",
        "Third ends it?",
    ]


def test_word_over_the_limit_is_cut_not_dropped():
    def chars(s):
        return len(s)

    chunks = chunk_text("ok " + "x" * 25, chars, max_tokens=10)
    assert all(len(c) <= 10 for c in chunks)
    assert "".join(chunks).replace(" ", "") == "ok" + "x" * 25


def test_short_text_is_one_chunk():
    assert chunk_text("Good pastries. Long lines.", words, max_tokens=256) == [
        "Good pastries. Long lines."
    ]
    assert chunk_text("  ", words, max_tokens=256) == []
