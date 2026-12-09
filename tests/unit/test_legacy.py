import math

import numpy as np
import pytest

from engine.legacy import (
    FREE_KM,
    PENALTY_PER_KM,
    STARS,
    LegacyDoc,
    haversine_km,
    legacy_minilm_location,
    legacy_tfidf,
)

LAT, LON = 42.3588336, -71.0578303
KM_PER_DEG_LAT = 111.32


def doc(key, text="", north_km=0.0):
    return LegacyDoc(key, key, LAT + north_km / KM_PER_DEG_LAT, LON, text)


class FakeEmbedder:
    """Puts doc i at a distance from the query that grows with the number in its text."""

    def embed_documents(self, texts):
        out = np.zeros((len(texts), 2), dtype=np.float32)
        for row, text in enumerate(texts):
            angle = int(text) * 0.1
            out[row] = (math.cos(angle), math.sin(angle))
        return out

    def embed_queries(self, texts):
        return np.array([[1.0, 0.0]] * len(texts), dtype=np.float32)


def test_tfidf_ranks_matching_doc_first():
    docs = [doc("a", "sushi and sashimi"), doc("b", "wood fired pizza"), doc("c", "tacos")]
    ranked = legacy_tfidf(docs, "pizza place")
    assert ranked[0][0] == "b"
    assert ranked[0][1] > 0
    assert [score for _, score in ranked[1:]] == [0.0, 0.0]
    assert [key for key, _ in ranked[1:]] == ["a", "c"]  # stable: ties keep input order


def test_tfidf_matches_sklearn_formula():
    # smooth_idf: idf = ln((1 + n) / (1 + df)) + 1; raw counts; rows L2-normalized.
    docs = [doc("a", "pizza pizza pasta"), doc("b", "pasta salad"), doc("c", "sushi")]
    idf_pizza = math.log(4 / 2) + 1
    idf_pasta = math.log(4 / 3) + 1
    pizza, pasta = 2 * idf_pizza, 1 * idf_pasta
    expected = pizza / math.hypot(pizza, pasta)  # the query is pizza alone, a unit vector
    ranked = dict(legacy_tfidf(docs, "pizza"))
    assert ranked["a"] == pytest.approx(expected, rel=1e-9)


def test_location_ties_keep_embedding_order_within_5km():
    # Embedding order is d0, d1, ...; listed shuffled, and all within 5 km.
    docs = [doc("d3", "3", 1.0), doc("d0", "0", 4.0), doc("d2", "2", 0.5), doc("d1", "1", 2.0)]
    ranked = legacy_minilm_location(docs, "q", LAT, LON, FakeEmbedder())
    assert [key for key, _ in ranked] == ["d0", "d1", "d2", "d3"]
    assert {score for _, score in ranked} == {STARS}


def test_location_orders_by_distance_beyond_5km():
    docs = [doc("d0", "0", 20.0), doc("d1", "1", 8.0), doc("d2", "2", 3.0), doc("d3", "3", 12.0)]
    ranked = legacy_minilm_location(docs, "q", LAT, LON, FakeEmbedder())
    assert [key for key, _ in ranked] == ["d2", "d1", "d3", "d0"]
    km = haversine_km(LAT, LON, docs[1].lat, docs[1].lon)
    assert dict(ranked)["d1"] == pytest.approx(STARS - PENALTY_PER_KM * (km - FREE_KM))


def test_location_looks_only_at_the_pool():
    docs = [doc(f"d{i}", str(i), 1.0) for i in range(5)]
    ranked = legacy_minilm_location(docs, "q", LAT, LON, FakeEmbedder(), pool=2)
    assert [key for key, _ in ranked] == ["d0", "d1"]
    vectors = FakeEmbedder().embed_documents([d.text for d in docs])
    again = legacy_minilm_location(docs, "q", LAT, LON, FakeEmbedder(), pool=2, vectors=vectors)
    assert again == ranked


def test_haversine_handles_opposite_points():
    # Rounding can push the inner term past 1 for points on opposite sides of the Earth.
    assert haversine_km(0.0, 0.0, 0.0, 180.0) == pytest.approx(math.pi * 6371.0, rel=1e-3)
    assert haversine_km(42.0, -71.0, -42.0, 109.0) == pytest.approx(math.pi * 6371.0, rel=1e-3)


@pytest.mark.parametrize(
    "args, message",
    [
        (["--lat", "91", "--lon", "0"], "--lat"),
        (["--lat", "0", "--lon", "-181"], "--lon"),
        (["--lat", "0", "--lon", "0", "--k", "0"], "--k"),
    ],
)
def test_legacy_cli_checks_numbers(args, message, capsys):
    from engine.cli import main

    argv = ["legacy", "--method", "minilm-location", "--q", "pizza", *args]
    assert main(argv) == 1  # before any database connection
    assert message in capsys.readouterr().err
