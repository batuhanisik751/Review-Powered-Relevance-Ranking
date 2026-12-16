"""The Markdown eval report: metrics with 95% CIs, a paired comparison, per-intent
nDCG@10 and the worst queries. Only the labels of the reported split's queries
are scored, so test-split labels never leak into a dev report.
"""

from __future__ import annotations

import math

import numpy as np

from engine.eval.metrics import RESAMPLES, Summary, evaluate, paired_bootstrap, per_query
from engine.eval.queries import INTENTS, Query
from engine.eval.systems import Run

JUDGED_MIN = 0.9  # PLAN: judged@10 below this is flagged
WORST = 5
TABLE_METRICS = ("ndcg@10", "mrr@10", "p@5", "recall@50", "judged@10")
HEADERS = ("nDCG@10", "MRR@10", "P@5", "Recall@50", "judged@10")
DASH = "—"


def latency_summary(latency_ms: dict[str, float]) -> tuple[float, float] | None:
    """(p50, p95) of the warm per-query latencies, or None for in-process systems."""
    if not latency_ms:
        return None
    p50, p95 = np.percentile(list(latency_ms.values()), [50, 95])
    return float(p50), float(p95)


def _cell(s: Summary) -> str:
    if s.n == 0 or math.isnan(s.mean):
        return DASH
    return f"{s.mean:.3f} ({s.ci_low:.3f}–{s.ci_high:.3f})"


def _mean(values: list[float]) -> str:
    return f"{sum(values) / len(values):.3f}" if values else DASH


def _intent_ndcg(
    runs: list[Run], values: dict[str, dict[str, dict[str, float]]], queries: list[Query]
) -> list[tuple[str, int, dict[str, list[float]]]]:
    """(intent, n, each run's per-query nDCG@10 for that intent's queries), in INTENTS
    order. n counts the intent's queries the first run has an nDCG@10 for."""
    rows = []
    for intent in INTENTS:
        ids = {q.id for q in queries if intent in q.intents}
        n = len(ids & set(values[runs[0].system]["ndcg@10"])) if runs else 0
        scores = {
            r.system: [v for q, v in values[r.system]["ndcg@10"].items() if q in ids] for r in runs
        }
        rows.append((intent, n, scores))
    return rows


def _worst(values: dict[str, dict[str, dict[str, float]]], focus: str) -> list[tuple[str, float]]:
    """The focus run's WORST lowest nDCG@10 queries, ties broken by query id."""
    return sorted(values[focus]["ndcg@10"].items(), key=lambda kv: (kv[1], kv[0]))[:WORST]


def build_report(
    runs: list[Run],
    qrels: dict[str, dict[str, int]],
    queries: list[Query],
    names: dict[str, str],
    orphans: int,
    *,
    baseline: str = "legacy_minilm_location",
    focus: str = "hybrid",
    test_run: tuple[int, str | None] | None = None,
) -> str:
    """qrels must already be mapped to the runs' place keys (see qrels.canonical).

    test_run is (which test-split run this is, the reason given with --again), for a
    test-split report: decision 5.3 publishes it whichever way it falls.
    """
    query_ids = {q.id for q in queries}
    scored = {q: g for q, g in qrels.items() if q in query_ids and g}
    split = runs[0].split if runs else (queries[0].split if queries else "?")
    date = runs[0].created_at[:10] if runs else "?"
    versions = sorted({r.index_version for r in runs})
    shas = sorted({r.git_sha for r in runs})
    by_system = {r.system: r for r in runs}
    if focus not in by_system and runs:
        focus = runs[0].system
    summaries = {r.system: evaluate(r.results, scored) for r in runs}
    values = {r.system: per_query(r.results, scored) for r in runs}

    out = [
        f"# Eval report: {split} split, {date}",
        "",
        f"- Queries scored: {len(scored)} of {len(queries)} {split} queries "
        "(queries with no labels are left out)",
        f"- Labels: {sum(len(g) for g in scored.values())} · Orphan labels: {orphans}",
        f"- Index version: {', '.join(map(str, versions))} · git {', '.join(shas)}",
        *(
            []
            if test_run is None
            else [
                f"- Test split run {test_run[0]}; reason: {test_run[1]}"
                if test_run[1]
                else f"- Test split run {test_run[0]} (the test split is run once)"
            ]
        ),
        "- Grades 0–3; binary metrics count grade ≥ 2. Cells are means with 95% bootstrap "
        f"intervals over queries ({RESAMPLES:,} resamples, seed 0). Latency is the warm "
        "round trip to the local eval server.",
        "",
        "## Metrics",
        "",
        "| System | " + " | ".join(HEADERS) + " | p50 ms | p95 ms |",
        "|---" * (len(HEADERS) + 3) + "|",
    ]
    flagged = []
    for r in runs:
        cells = [_cell(summaries[r.system][m]) for m in TABLE_METRICS]
        judged = summaries[r.system]["judged@10"]
        if judged.n and judged.mean < JUDGED_MIN:
            cells[-1] += " (low: pool more)"
            flagged.append(r.system)
        latency = latency_summary(r.latency_ms)
        timing = [f"{v:.0f}" for v in latency] if latency else [DASH, DASH]
        out.append(f"| {r.system} | " + " | ".join(cells + timing) + " |")
    n_ndcg = {s.n for s in (summaries[r.system]["ndcg@10"] for r in runs)}
    out += [
        "",
        f"nDCG@10 leaves out queries whose labels are all 0 (n = {', '.join(map(str, n_ndcg))}); "
        "MRR@10 and Recall@50 leave out queries with nothing graded 2 or 3.",
    ]
    if flagged:
        out += [
            "",
            f"judged@10 is below {JUDGED_MIN} for {', '.join(flagged)}: too many of its top 10 "
            "have no label, so its numbers are not trustworthy yet. Run "
            "`engine eval pool --add-run <its run file>`, label the new places, and rerun.",
        ]

    if focus in by_system and baseline in by_system and focus != baseline:
        a, b = values[focus]["ndcg@10"], values[baseline]["ndcg@10"]
        common = sorted(set(a) & set(b))
        d = paired_bootstrap([a[q] for q in common], [b[q] for q in common])
        if d.n:
            out += [
                "",
                f"## {focus} vs {baseline}",
                "",
                f"nDCG@10 delta {d.delta:+.3f} (95% CI {d.ci_low:+.3f} to {d.ci_high:+.3f}), "
                f"p = {d.p:.3f}, paired bootstrap over {d.n} queries.",
            ]

    out += [
        "",
        "## nDCG@10 by intent",
        "",
        "| Intent | n | " + " | ".join(r.system for r in runs) + " |",
        "|---" * (len(runs) + 2) + "|",
    ]
    for intent, n, scores in _intent_ndcg(runs, values, queries):
        means = [_mean(scores[r.system]) for r in runs]
        out.append(f"| {intent} | {n} | " + " | ".join(means) + " |")

    if focus in by_system:
        text = {q.id: q.text for q in queries}
        out += ["", f"## Worst {WORST} queries ({focus}, nDCG@10)", ""]
        for i, (query_id, score) in enumerate(_worst(values, focus), 1):
            top = []
            for key in list(dict.fromkeys(by_system[focus].results.get(query_id, [])))[:3]:
                grade = scored[query_id].get(key)
                label = "unlabeled" if grade is None else str(grade)
                top.append(f"{names.get(key, key)} ({label})")
            out.append(f'{i}. "{text[query_id]}": {score:.3f}. Top 3: {", ".join(top) or "none"}')
    return "\n".join(out) + "\n"


def _number(value: float) -> float | None:
    # Full precision, so the site rounds each number to 3 places exactly as the report does;
    # rounding to 6 places first can turn 0.747499... into 0.7475 and show 0.748.
    return None if math.isnan(value) else float(value)


def metrics_summary(
    runs: list[Run],
    qrels: dict[str, dict[str, int]],
    queries: list[Query],
    *,
    baseline: str = "legacy_minilm_location",
    focus: str = "hybrid",
) -> dict:
    """One split's results for the site (GET /api/v1/metrics): the report's table metrics
    with their 95% CIs for each run, mean nDCG@10 per intent, and the focus run's worst
    queries, as the report has them. A metric with no value is None, never NaN."""
    query_ids = {q.id for q in queries}
    scored = {q: g for q, g in qrels.items() if q in query_ids and g}
    by_system = {r.system: r for r in runs}
    if focus not in by_system and runs:
        focus = runs[0].system
    values = {r.system: per_query(r.results, scored) for r in runs}
    text = {q.id: q.text for q in queries}
    systems = []
    for run in runs:
        summaries = evaluate(run.results, scored)
        metrics = {}
        for name in TABLE_METRICS:
            s = summaries[name]
            metrics[name] = {
                "mean": _number(s.mean),
                "ciLow": _number(s.ci_low),
                "ciHigh": _number(s.ci_high),
                "n": s.n,
            }
        systems.append({"system": run.system, "metrics": metrics})
    return {
        "split": runs[0].split if runs else "?",
        "createdAt": runs[0].created_at if runs else None,
        "gitSha": ", ".join(sorted({r.git_sha for r in runs})),
        "indexVersion": max((r.index_version for r in runs), default=None),
        "queries": len(scored),
        "baseline": baseline,
        "systems": systems,
        "byIntent": [
            {
                "intent": intent,
                "queries": n,
                "systems": {
                    system: _number(sum(v) / len(v)) if v else None for system, v in scores.items()
                },
            }
            for intent, n, scores in _intent_ndcg(runs, values, queries)
        ],
        "worst": [
            {"queryId": query_id, "text": text[query_id], "ndcg10": _number(score)}
            for query_id, score in (_worst(values, focus) if runs else [])
        ],
    }
