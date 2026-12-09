"""The refresh gate: a new index version goes live only if its dev nDCG@10 is no
more than MAX_DROP below the live version's (PLAN Phase 4, task 4.5)."""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path

from engine.eval.metrics import evaluate, per_query
from engine.eval.places import alias_map
from engine.eval.qrels import canonical
from engine.eval.queries import Query
from engine.eval.systems import RUN_K, EvalSetupError, Run, run_api, save_run

MAX_DROP = 0.02


@dataclass(frozen=True)
class GateResult:
    passed: bool
    live: float | None
    new: float | None
    drop: float | None
    reason: str
    queries: int = 0  # dev queries scored under both versions
    live_judged: float | None = None  # mean judged@10 of each version's hybrid run
    new_judged: float | None = None
    live_orphans: int = 0  # labels matching no place of each version
    new_orphans: int = 0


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
        return GateResult(
            False,
            live_ndcg,
            None,
            None,
            "failed: the new version can't be scored (none of the dev labels matches its "
            "places); see the orphan count and engine eval check",
        )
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
    """(live version id, finished building version id), either None when there is none.

    A building version counts only once its build finished (sources.complete); a
    crashed build that couldn't clean up after itself is never gated or promoted.
    """
    rows = dict(
        conn.execute(
            "select status, max(id) from index_version "
            "where status = 'live' or (status = 'building' and sources -> 'complete' = 'true') "
            "group by status"
        ).fetchall()
    )
    live, building = rows.get("live"), rows.get("building")
    return (None if live is None else int(live), None if building is None else int(building))


def _mean(values) -> float | None:
    values = list(values)
    return sum(values) / len(values) if values else None


def run_gate(
    conn,
    base_url: str,
    queries: list[Query],
    labels: dict[str, dict[str, int]],
    max_drop: float = MAX_DROP,
    runs_dir: Path | None = None,
) -> GateResult:
    """Run hybrid on the dev queries against the live and the building version (through
    the eval server's indexVersion), score each with its own version's alias map, and
    compare their nDCG@10 over the queries scored under both. Test-split queries and
    their labels are never scored."""
    dev = [q for q in queries if q.split == "dev"]
    dev_ids = {q.id for q in dev}
    live, building = index_versions(conn)
    if building is None:
        raise EvalSetupError(
            "no finished index version is waiting; run engine index build --no-switch"
        )
    if live is None:
        return gate_decision(None, None, max_drop)
    ndcg, judged, orphans = {}, {}, {}
    for version, tag in ((live, "live"), (building, "new")):
        run = run_api(base_url, "hybrid", dev, RUN_K, index_version=version)
        if runs_dir is not None:
            save_run(run, runs_dir, tag=f"gate-{tag}")
        qrels, lost = canonical(labels, alias_map(conn, version))
        scores = per_query(run.results, {q: g for q, g in qrels.items() if q in dev_ids})
        ndcg[version], judged[version] = scores["ndcg@10"], scores["judged@10"]
        orphans[version] = len(lost)
    common = sorted(set(ndcg[live]) & set(ndcg[building]))
    details = {
        "queries": len(common),
        "live_judged": _mean(judged[live].values()),
        "new_judged": _mean(judged[building].values()),
        "live_orphans": orphans[live],
        "new_orphans": orphans[building],
    }
    if not ndcg[live]:
        return GateResult(
            False,
            None,
            None,
            None,
            "failed: no dev label matches the live version's places either; run engine eval check",
            **details,
        )
    decision = gate_decision(
        _mean(ndcg[live][q] for q in common) if common else _mean(ndcg[live].values()),
        _mean(ndcg[building][q] for q in common),
        max_drop,
    )
    return GateResult(
        decision.passed, decision.live, decision.new, decision.drop, decision.reason, **details
    )
