"""The 2025 course project's two rankers, rebuilt on the open data, as baselines.

From yelp_code.ipynb on the longitude_latitude branch:

- TF-IDF: `TfidfVectorizer()` with its defaults, fit on one string per business (its
  reviews joined), the query transformed into that space, cosine similarity, sorted
  descending.
- MiniLM + location (`rank_by_location_with_embeddings`): all-MiniLM-L6-v2 embeddings in
  a FAISS `IndexFlatL2`, the 100 nearest to the query, kept if in the user's state or a
  bordering one, scored `stars - 0.005 * (km - 5)` when over 5 km (haversine, R = 6371)
  and `stars` otherwise, then a stable sort, descending, top 10.

Deviations here:

- The model is the ONNX export of the same weights (engine.index.embed), not PyTorch.
- No NLTK pre-tokenizing; scikit-learn's own tokenizer only.
- A document is a place's profile and Wikivoyage text, not Yelp reviews.
- Stars are a constant STARS (open data has none), so within 5 km the embedding order
  stands, and beyond that it is distance order.
- The state filter is left out: all of the data is in Massachusetts.
- The notebook embedded a 1% random sample while indexing business ids over the whole
  corpus, so its results pointed at the wrong businesses; that is not reproduced.
"""

import math
from collections.abc import Sequence
from dataclasses import dataclass

import numpy as np

STARS = 3.0
PENALTY_PER_KM = 0.005
FREE_KM = 5.0
POOL = 100
EARTH_RADIUS_KM = 6371  # as the notebook's haversine


@dataclass(frozen=True)
class LegacyDoc:
    key: str
    name: str
    lat: float
    lon: float
    text: str


def load_corpus(conn) -> list[LegacyDoc]:
    """One document per place of the live version: its chunks' text, profile first."""
    rows = conn.execute(
        """
        select p.key, p.name, p.lat, p.lon,
               string_agg(c.text, ' ' order by
                   array_position(array['profile', 'description', 'review'], c.kind),
                   c.position, c.id)
        from place p
        join index_version v on v.id = p.index_version and v.status = 'live'
        join chunk c on c.place_id = p.id
        group by p.id
        order by p.key
        """
    ).fetchall()
    return [LegacyDoc(*row) for row in rows]


def _top(keys: Sequence[str], scores: Sequence[float], k: int) -> list[tuple[str, float]]:
    """Stable sort, descending: equal scores keep their input order."""
    order = sorted(range(len(scores)), key=lambda i: -scores[i])
    return [(keys[i], float(scores[i])) for i in order[:k]]


def legacy_tfidf(docs: Sequence[LegacyDoc], query: str, k: int = 10) -> list[tuple[str, float]]:
    from sklearn.feature_extraction.text import TfidfVectorizer
    from sklearn.metrics.pairwise import cosine_similarity

    vectorizer = TfidfVectorizer()
    matrix = vectorizer.fit_transform([d.text for d in docs])
    scores = cosine_similarity(vectorizer.transform([query]), matrix).ravel()
    return _top([d.key for d in docs], scores.tolist(), k)


def haversine_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    lat1, lon1, lat2, lon2 = map(math.radians, (lat1, lon1, lat2, lon2))
    h = (
        math.sin((lat2 - lat1) / 2) ** 2
        + math.cos(lat1) * math.cos(lat2) * math.sin((lon2 - lon1) / 2) ** 2
    )
    return 2 * EARTH_RADIUS_KM * math.asin(math.sqrt(min(1.0, h)))


def legacy_minilm_location(
    docs: Sequence[LegacyDoc],
    query: str,
    lat: float,
    lon: float,
    embedder,
    k: int = 10,
    pool: int = POOL,
    vectors: np.ndarray | None = None,
) -> list[tuple[str, float]]:
    """vectors: the docs' embeddings, if already computed (one row per doc, same order).

    Each document is embedded whole, cut at the model's 256 tokens as SentenceTransformer
    did. The vectors are normalized, so exact L2 order is IndexFlatL2's order.
    """
    if vectors is None:
        vectors = embedder.embed_documents([d.text for d in docs])
    query_vector = embedder.embed_queries([query])[0]
    distances = ((vectors - query_vector) ** 2).sum(axis=1)
    nearest = np.argsort(distances, kind="stable")[:pool]
    keys, scores = [], []
    for i in nearest:
        km = haversine_km(lat, lon, docs[i].lat, docs[i].lon)
        keys.append(docs[i].key)
        scores.append(STARS - PENALTY_PER_KM * (km - FREE_KM) if km > FREE_KM else STARS)
    return _top(keys, scores, k)
