"""The refresh gate: a new index version goes live only if its dev nDCG@10 is no
more than MAX_DROP below the live version's (PLAN Phase 4, task 4.5)."""

from __future__ import annotations

from dataclasses import dataclass

from engine.eval.metrics import evaluate
from engine.eval.places import alias_map
from engine.eval.qrels import canonical
from engine.eval.queries import Query
from engine.eval.systems import RUN_K, EvalSetupError, Run, run_api

MAX_DROP = 0.02


@dataclass(frozen=True)
class GateResult:
    passed: bool
    live: float | None
    new: float | None
    drop: float | None
    reason: str


def ndcg10(run: Run, qrels: dict[str, dict[str, int]], query_ids: set[str]) -> float | None:
    """Mean nDCG@10 over the labeled queries among query_ids (the dev split), or None
    when none is scored. Labels of other queries are ignored, never scored as empty."""
    scored = {q: g for q, g in qrels.items() if q in query_ids}
    summary = evaluate(run.results, scored)["ndcg@10"]
    return summary.mean if summary.n else None


def gate_decision(
    live_ndcg: float | None, new_ndcg: float | None, max_drop: float = MAX_DROP
) -> GateResult:
    if live_ndcg is None:
        return GateResult(True, None, new_ndcg, None, "passed: no live version to compare with")
    if new_ndcg is None:
        return GateResult(True, live_ndcg, None, None, "passed: no labels to score with yet")
    drop = live_ndcg - new_ndcg
    if drop > max_drop + 1e-12:
        return GateResult(
            False,
            live_ndcg,
            new_ndcg,
            drop,
            f"failed: dev nDCG@10 fell {drop:.3f}, more than the {max_drop} allowed",
        )
    return GateResult(
        True, live_ndcg, new_ndcg, drop, f"passed: dev nDCG@10 changed by {-drop:+.3f}"
    )


def index_versions(conn) -> tuple[int | None, int | None]:
    """(live version id, building version id), either None when there is none."""
    rows = dict(
        conn.execute(
            "select status, max(id) from index_version "
            "where status in ('live', 'building') group by status"
        ).fetchall()
    )
    live, building = rows.get("live"), rows.get("building")
    return (None if live is None else int(live), None if building is None else int(building))


def run_gate(
    conn,
    base_url: str,
    queries: list[Query],
    labels: dict[str, dict[str, int]],
    max_drop: float = MAX_DROP,
) -> GateResult:
    """Run hybrid on the dev queries against the live and the building version (through
    the eval server's indexVersion), score each with its own version's alias map, and
    decide. Test-split queries and their labels are never used."""
    dev = [q for q in queries if q.split == "dev"]
    dev_ids = {q.id for q in dev}
    live, building = index_versions(conn)
    if building is None:
        raise EvalSetupError("no index version is waiting; run engine index build --no-switch")
    if live is None:
        return gate_decision(None, None, max_drop)
    scores = {}
    for version in (live, building):
        run = run_api(base_url, "hybrid", dev, RUN_K, index_version=version)
        qrels, _ = canonical(labels, alias_map(conn, version))
        scores[version] = ndcg10(run, qrels, dev_ids)
    return gate_decision(scores[live], scores[building], max_drop)
