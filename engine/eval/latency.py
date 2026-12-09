"""Task 5.7: the warm latency check (decision 5.2: p95 under 500 ms over 200 requests).

Requests are the dev queries cycled in a seeded shuffle, never the test queries, sent as
the site sends them: hybrid mode with the API's default limit and weights. One warm-up
pass over the distinct queries goes first and isn't timed, so this measures a warm
server. The first request after the free database idles (the wake-up) is measured apart,
on the deployed database.
"""

from __future__ import annotations

import random
import time
from dataclasses import dataclass

import numpy as np

from engine.eval.queries import Query
from engine.eval.systems import EvalRunError, _get, _search_url

REQUESTS = 200
BUDGET_MS = 500.0


@dataclass(frozen=True)
class LatencyResult:
    p50: float
    p95: float
    p99: float
    n: int
    over_budget: bool


def latency_requests(queries: list[Query], n: int = REQUESTS, seed: int = 0) -> list[Query]:
    """The dev queries, shuffled with the seed and cycled until there are n."""
    dev = [q for q in queries if q.split == "dev"]
    if not dev:
        raise ValueError("no dev queries to time")
    order = sorted(dev, key=lambda q: q.id)
    random.Random(seed).shuffle(order)
    return [order[i % len(order)] for i in range(n)]


def _params(q: Query) -> dict[str, str]:
    params = {"q": q.text, "city": q.city, "mode": "hybrid"}
    if q.user_location:
        params["lat"], params["lon"] = (str(v) for v in q.user_location)
    return params


def _request(base_url: str, q: Query) -> float:
    start = time.perf_counter()
    status, body = _get(_search_url(base_url, _params(q)))
    elapsed = (time.perf_counter() - start) * 1000
    if status != 200:
        detail = body.get("detail") or body.get("error") or ""
        raise EvalRunError(f"latency: query {q.id} got HTTP {status} {detail}".rstrip())
    if "lexical_only" in body.get("notices", []):
        raise EvalRunError(
            f"latency: query {q.id} fell back to keyword search (lexical_only), so this would "
            "not time hybrid search; check the model files where the server runs"
        )
    return elapsed


def measure(base_url: str, requests: list[Query], budget_ms: float = BUDGET_MS) -> LatencyResult:
    """One untimed warm-up pass over the distinct queries, then the timed requests in order."""
    if not requests:
        raise ValueError("no requests to time")
    for q in {q.id: q for q in requests}.values():
        _request(base_url, q)
    times = [_request(base_url, q) for q in requests]
    p50, p95, p99 = (float(v) for v in np.percentile(times, [50, 95, 99]))
    return LatencyResult(p50, p95, p99, len(times), p95 > budget_ms)
