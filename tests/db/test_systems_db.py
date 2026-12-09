import numpy as np

import engine.eval.systems as systems
from engine.eval.queries import Query
from engine.eval.systems import run_legacy
from engine.sources.base import load_city
from tests.db.test_build import FakeEmbedder

BOSTON = load_city("boston")


class QueryEmbedder(FakeEmbedder):
    def embed_queries(self, texts):
        return np.asarray(self.embed_documents(texts))


def test_legacy_runs_use_location_or_city_center(seeded, monkeypatch):
    seen = []
    real = systems.legacy_minilm_location

    def spy(docs, query, lat, lon, embedder, k, **kw):
        seen.append((query, lat, lon))
        return real(docs, query, lat, lon, embedder, k, **kw)

    monkeypatch.setattr(systems, "legacy_minilm_location", spy)
    queries = [
        Query("b1", "whiskey cocktail bar", "boston", ("vibe",), "dev", None),
        Query("b2", "coffee near me", "boston", ("cuisine",), "dev", (42.36, -71.06)),
    ]
    run = run_legacy(seeded, "legacy_minilm_location", queries, k=5, embedder=QueryEmbedder())
    assert seen == [("whiskey cocktail bar", *BOSTON.center), ("coffee near me", 42.36, -71.06)]
    assert set(run.results) == {"b1", "b2"}
    assert all(len(keys) == 5 for keys in run.results.values())
    assert run.latency_ms == {}
    tfidf = run_legacy(seeded, "legacy_tfidf", queries, k=3)
    assert len(tfidf.results["b1"]) <= 3
    assert tfidf.index_version == run.index_version > 0
