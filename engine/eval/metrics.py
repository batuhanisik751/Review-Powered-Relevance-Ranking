"""Ranking metrics with bootstrap confidence intervals (PLAN Phase 4 definitions).

Grades: 0 not relevant, 1 marginal, 2 relevant, 3 ideal. Binary metrics count
grade >= REL. A metric returns None when it is undefined for a query (say nDCG
when every label is 0): that query is left out of the metric's mean, not counted
as 0. Repeated keys in a ranking count once, at their first rank.
"""

from __future__ import annotations

import math
from collections.abc import Callable
from dataclasses import dataclass

import numpy as np

REL = 2
RESAMPLES = 10_000


@dataclass(frozen=True)
class Summary:
    mean: float
    ci_low: float
    ci_high: float
    n: int


@dataclass(frozen=True)
class Delta:
    delta: float
    ci_low: float
    ci_high: float
    p: float
    n: int


def _unique(ranked: list[str]) -> list[str]:
    return list(dict.fromkeys(ranked))


def _dcg(grades: list[int]) -> float:
    return sum((2**g - 1) / math.log2(rank + 1) for rank, g in enumerate(grades, 1))


def ndcg_at_k(ranked: list[str], qrels: dict[str, int], k: int) -> float | None:
    """Gain 2^g - 1, discount log2(rank + 1); the ideal ranking uses every label."""
    ideal = _dcg(sorted(qrels.values(), reverse=True)[:k])
    if ideal == 0:
        return None
    return _dcg([qrels.get(key, 0) for key in _unique(ranked)[:k]]) / ideal


def _relevant(qrels: dict[str, int], rel: int) -> set[str]:
    return {key for key, grade in qrels.items() if grade >= rel}


def average_precision(ranked: list[str], qrels: dict[str, int], rel: int = REL) -> float | None:
    """Divides by every relevant label of the query, not only the retrieved ones."""
    relevant = _relevant(qrels, rel)
    if not relevant:
        return None
    hits, total = 0, 0.0
    for rank, key in enumerate(_unique(ranked), 1):
        if key in relevant:
            hits += 1
            total += hits / rank
    return total / len(relevant)


def mrr_at_k(ranked: list[str], qrels: dict[str, int], k: int, rel: int = REL) -> float | None:
    relevant = _relevant(qrels, rel)
    if not relevant:
        return None
    for rank, key in enumerate(_unique(ranked)[:k], 1):
        if key in relevant:
            return 1 / rank
    return 0.0


def precision_at_k(ranked: list[str], qrels: dict[str, int], k: int, rel: int = REL) -> float:
    """Missing ranks count as not relevant, so a short ranking is divided by k."""
    relevant = _relevant(qrels, rel)
    return sum(key in relevant for key in _unique(ranked)[:k]) / k


def recall_at_k(ranked: list[str], qrels: dict[str, int], k: int, rel: int = REL) -> float | None:
    relevant = _relevant(qrels, rel)
    if not relevant:
        return None
    return sum(key in relevant for key in _unique(ranked)[:k]) / len(relevant)


def judged_at_k(ranked: list[str], qrels: dict[str, int], k: int) -> float | None:
    """Share of the returned top k that has a label; None for an empty ranking."""
    top = _unique(ranked)[:k]
    if not top:
        return None
    return sum(key in qrels for key in top) / len(top)


METRICS: dict[str, Callable[[list[str], dict[str, int]], float | None]] = {
    "ndcg@10": lambda r, q: ndcg_at_k(r, q, 10),
    "map": average_precision,
    "mrr@10": lambda r, q: mrr_at_k(r, q, 10),
    "p@5": lambda r, q: precision_at_k(r, q, 5),
    "recall@50": lambda r, q: recall_at_k(r, q, 50),
    "judged@10": lambda r, q: judged_at_k(r, q, 10),
}


def per_query(
    run: dict[str, list[str]], qrels: dict[str, dict[str, int]]
) -> dict[str, dict[str, float]]:
    """metric -> query id -> value, for every labeled query where the metric is defined.

    A labeled query missing from the run counts as an empty ranking; a query with
    no labels at all is skipped.
    """
    out: dict[str, dict[str, float]] = {name: {} for name in METRICS}
    for query_id in sorted(qrels):
        if not qrels[query_id]:
            continue
        ranked = run.get(query_id, [])
        for name, metric in METRICS.items():
            value = metric(ranked, qrels[query_id])
            if value is not None:
                out[name][query_id] = value
    return out


def bootstrap(values: list[float], n: int = RESAMPLES, seed: int = 0) -> Summary:
    """Mean with a 95% percentile bootstrap interval over queries."""
    if not values:
        return Summary(math.nan, math.nan, math.nan, 0)
    data = np.asarray(values, dtype=float)
    rng = np.random.default_rng(seed)
    means = data[rng.integers(0, len(data), size=(n, len(data)))].mean(axis=1)
    low, high = np.percentile(means, [2.5, 97.5])
    return Summary(float(data.mean()), float(low), float(high), len(data))


def evaluate(run: dict[str, list[str]], qrels: dict[str, dict[str, int]]) -> dict[str, Summary]:
    scores = per_query(run, qrels)
    return {name: bootstrap([v for _, v in sorted(scores[name].items())]) for name in METRICS}


def paired_bootstrap(a: list[float], b: list[float], n: int = RESAMPLES, seed: int = 0) -> Delta:
    """mean(a - b) with a 95% interval and a two-sided p, resampling queries in pairs."""
    if len(a) != len(b):
        raise ValueError(f"paired values differ in length: {len(a)} vs {len(b)}")
    if not a:
        return Delta(math.nan, math.nan, math.nan, math.nan, 0)
    diff = np.asarray(a, dtype=float) - np.asarray(b, dtype=float)
    rng = np.random.default_rng(seed)
    means = diff[rng.integers(0, len(diff), size=(n, len(diff)))].mean(axis=1)
    low, high = np.percentile(means, [2.5, 97.5])
    p = min(1.0, 2 * min(float((means <= 0).mean()), float((means >= 0).mean())))
    return Delta(float(diff.mean()), float(low), float(high), p, len(diff))
