"""`engine eval ...`: the eval commands."""

from __future__ import annotations

import argparse
import json
import math
import sys
import tempfile
from contextlib import nullcontext
from dataclasses import asdict
from pathlib import Path

import numpy as np

from engine.argtypes import count, non_negative, positive
from engine.eval.experiments import (
    EVAL_MD,
    EXPERIMENT_RUNS_DIR,
    ExperimentFileError,
    finalist_pairs,
    format_table,
    load_experiment,
    log_line,
    run_experiment,
    update_log,
)
from engine.eval.gate import MAX_DROP, index_versions, run_gate
from engine.eval.label import order_items, run_session, terminal_key_reader, terminal_show
from engine.eval.latency import BUDGET_MS, REQUESTS, latency_requests, measure
from engine.eval.places import PlaceCard, alias_map, place_cards, place_names
from engine.eval.pool import (
    POOL_DEPTH,
    POOL_PATH,
    LabelStatus,
    label_status,
    load_pool,
    pool_pairs,
    update_pool,
)
from engine.eval.qrels import QRELS_PATH, QrelsError, canonical, load_qrels
from engine.eval.queries import (
    EVAL_DIR,
    INTENTS,
    LOCK_PATH,
    QUERIES_PATH,
    SPLITS,
    Query,
    QuerySetError,
    freeze,
    intent_counts,
    load_frozen,
    load_queries,
)
from engine.eval.report import build_report, metrics_summary
from engine.eval.systems import (
    API_SYSTEMS,
    RUN_K,
    SYSTEMS,
    EvalRunError,
    EvalSetupError,
    Run,
    check_eval_mode,
    check_versions,
    load_run,
    run_stamp,
    run_systems,
    save_run,
)
from engine.eval.tune import load_tune, run_tune, tune_log_line

RUNS_DIR = EVAL_DIR / "runs"
REPORTS_DIR = EVAL_DIR / "reports"
POOL_RUNS_DIR = RUNS_DIR / "pool"
METRICS_PATH = EVAL_DIR.parent / "web" / "data" / "metrics.json"  # GET /api/v1/metrics serves it
GATE_RUNS_DIR = RUNS_DIR / "gate"

THIN_INTENT = 5  # warn when an intent has fewer queries than this


def add_parser(commands) -> None:
    ev = commands.add_parser("eval", help="evaluation: queries, labels, runs, the gate")
    ev_commands = ev.add_subparsers(dest="eval_command", metavar="<eval command>", required=True)
    queries = ev_commands.add_parser("queries", help="the query set in eval/queries.yaml")
    q_commands = queries.add_subparsers(
        dest="queries_command", metavar="<queries command>", required=True
    )
    for name, text in [
        ("check", "check eval/queries.yaml and count queries per intent"),
        ("freeze", "check, then record the file's hash in eval/queries.lock"),
    ]:
        cmd = q_commands.add_parser(name, help=text)
        cmd.add_argument("--queries", type=Path, default=QUERIES_PATH, help=argparse.SUPPRESS)
        cmd.add_argument("--lock", type=Path, default=LOCK_PATH, help=argparse.SUPPRESS)
    run = ev_commands.add_parser("run", help="run systems on a split, save runs, write a report")
    run.add_argument(
        "--systems", required=True, help=f"comma-separated, from: {', '.join(SYSTEMS)}"
    )
    run.add_argument("--split", choices=SPLITS, required=True)
    run.add_argument(
        "--final", action="store_true", help="allow --split test (once, at the end of Phase 5)"
    )
    run.add_argument(
        "--again",
        metavar="REASON",
        help="run the test split another time; the reason is printed in the report",
    )
    run.add_argument("--base-url", help="use a running server started with EVAL_MODE=1")
    run.add_argument(
        "--skip-build", action="store_true", help="reuse the last npm run build in web/"
    )
    # Smoke tests: another query file skips the lock and split-size checks.
    run.add_argument("--queries", type=Path, default=QUERIES_PATH, help=argparse.SUPPRESS)
    run.add_argument("--runs-dir", type=Path, help=argparse.SUPPRESS)
    run.add_argument("--reports-dir", type=Path, help=argparse.SUPPRESS)
    pool = ev_commands.add_parser(
        "pool", help="add each system's top places per query to eval/pool.tsv (no metrics)"
    )
    pool.add_argument("--depth", type=count, default=POOL_DEPTH, help="top places per system")
    pool.add_argument(
        "--add-run", type=Path, nargs="+", metavar="FILE", help="pool these saved runs instead"
    )
    pool.add_argument("--base-url", help="use a running server started with EVAL_MODE=1")
    pool.add_argument("--skip-build", action="store_true", help="reuse the last npm run build")
    label = ev_commands.add_parser("label", help="grade pooled places in the terminal (resumable)")
    check = ev_commands.add_parser("check", help="pool size, labeled, pending and orphan labels")
    for cmd in (pool, label, check):
        cmd.add_argument(
            "--index-version",
            type=count,
            help="map keys with this version, not the live one (to label a version waiting "
            "behind a failed gate)",
        )
    gate = ev_commands.add_parser(
        "gate", help="compare the building index version with the live one on dev nDCG@10"
    )
    gate.add_argument("--max-drop", type=non_negative, default=MAX_DROP, help="default 0.02")
    gate.add_argument("--base-url", help="use a running server started with EVAL_MODE=1")
    gate.add_argument("--skip-build", action="store_true", help="reuse the last npm run build")
    gate.add_argument("--lock", type=Path, default=LOCK_PATH, help=argparse.SUPPRESS)
    gate.add_argument("--qrels", type=Path, default=QRELS_PATH, help=argparse.SUPPRESS)
    experiment = ev_commands.add_parser(
        "experiment", help="run an experiment file's variants on dev, compare, log the result"
    )
    experiment.add_argument("file", type=Path, help="an eval/experiments/*.yaml file")
    experiment.add_argument(
        "--pool-finalists",
        action="store_true",
        help="add the top 10s of finalists with judged@10 under 0.9 to eval/pool.tsv",
    )
    experiment.add_argument("--base-url", help="use a running server started with EVAL_MODE=1")
    experiment.add_argument("--skip-build", action="store_true", help="reuse the last npm build")
    # Smoke tests: another query file writes runs, the pool and no log to a temp folder.
    experiment.add_argument("--queries", type=Path, default=QUERIES_PATH, help=argparse.SUPPRESS)
    experiment.add_argument("--qrels", type=Path, default=QRELS_PATH, help=argparse.SUPPRESS)
    latency = ev_commands.add_parser(
        "latency", help="time warm hybrid searches on the dev queries (Task 5.7)"
    )
    latency.add_argument("--requests", type=count, default=REQUESTS, help="timed requests (200)")
    latency.add_argument(
        "--budget-ms", type=positive, default=BUDGET_MS, help="the p95 budget in ms (500)"
    )
    latency.add_argument(
        "--base-url", help="time a running server started with EVAL_MODE=1 instead of a local build"
    )
    latency.add_argument("--skip-build", action="store_true", help="reuse the last npm build")
    latency.add_argument("--queries", type=Path, default=QUERIES_PATH, help=argparse.SUPPRESS)
    tune = ev_commands.add_parser(
        "tune", help="search the weights on dev, one setting at a time (Task 5.4)"
    )
    tune.add_argument(
        "file", type=Path, help="a tune file, such as eval/experiments/5.4-weights.yaml"
    )
    tune.add_argument(
        "--pool-finalists",
        action="store_true",
        help="add the 3 best weight sets' unlabeled top-10 places to the pool (decision 5.4)",
    )
    tune.add_argument("--base-url", help="use a running server started with EVAL_MODE=1")
    tune.add_argument("--skip-build", action="store_true", help="reuse the last npm build")
    tune.add_argument("--queries", type=Path, default=QUERIES_PATH, help=argparse.SUPPRESS)
    tune.add_argument("--qrels", type=Path, default=QRELS_PATH, help=argparse.SUPPRESS)


def _print_counts(queries) -> None:
    counts = intent_counts(queries)
    per_split = {s: sum(q.split == s for q in queries) for s in SPLITS}
    print(f"{len(queries)} queries: {per_split['dev']} dev, {per_split['test']} test")
    print(f"{'intent':<10} {'dev':>4} {'test':>5}")
    for intent in INTENTS:
        c = counts[intent]
        print(f"{intent:<10} {c['dev']:>4} {c['test']:>5}")
    for intent in INTENTS:
        total = sum(counts[intent].values())
        if total < THIN_INTENT:
            print(f"warning: only {total} queries are tagged {intent!r}", file=sys.stderr)


def parse_systems(text: str) -> list[str]:
    systems = [s.strip() for s in text.split(",") if s.strip()]
    for system in systems:
        if system not in SYSTEMS:
            raise ValueError(f"unknown system {system!r}; choose from {', '.join(SYSTEMS)}")
    if not systems:
        raise ValueError("--systems is empty")
    return list(dict.fromkeys(systems))


def eval_queries(path: Path, split: str | None = None) -> list[Query]:
    """The frozen set from eval/queries.yaml, or any other file unchecked (smoke tests)."""
    queries = (
        load_frozen(path, LOCK_PATH)
        if path.resolve() == QUERIES_PATH.resolve()
        else load_queries(path, {})
    )
    return [q for q in queries if split is None or q.split == split]


def output_dirs(args) -> tuple[Path, Path]:
    """Where runs and the report go: eval/runs and eval/reports for the real query set; a
    temporary folder for another query file (a smoke test), so it never mixes in."""
    if args.queries.resolve() == QUERIES_PATH.resolve():
        return args.runs_dir or RUNS_DIR, args.reports_dir or REPORTS_DIR
    if args.runs_dir and args.reports_dir:
        return args.runs_dir, args.reports_dir  # no temp folder left behind
    smoke = Path(tempfile.mkdtemp(prefix="rprr-eval-smoke-"))
    return args.runs_dir or smoke, args.reports_dir or smoke


def metrics_path_for(args) -> Path | None:
    """Where the site's metrics go: web/data/metrics.json for a run of every system on the
    real query set; nowhere for a smoke run or a run of some systems, which would leave the
    site's table without the baseline it names."""
    if args.queries.resolve() != QUERIES_PATH.resolve():
        return None
    return METRICS_PATH if set(parse_systems(args.systems)) == set(SYSTEMS) else None


def write_metrics(path: Path, summary: dict) -> None:
    """Put one split's summary in the metrics file, keeping the other split's."""
    try:
        current = json.loads(path.read_text(encoding="utf-8"))
    except (FileNotFoundError, ValueError):
        current = {}
    splits = current.get("splits", {}) if current.get("status") == "ready" else {}
    splits[summary["split"]] = summary
    data = {"status": "ready", "splits": dict(sorted(splits.items()))}
    path.write_text(json.dumps(data, indent=2, allow_nan=False) + "\n", encoding="utf-8")


def server_for(base_url: str | None, skip_build: bool):
    if base_url:
        return nullcontext(base_url)
    from engine.eval.server import eval_server

    return eval_server(build=not skip_build)


def latency_line(run: Run) -> str:
    if not run.latency_ms:
        return ""
    p50, p95 = np.percentile(list(run.latency_ms.values()), [50, 95])
    return f", warm p50 {p50:.0f} ms, p95 {p95:.0f} ms"


def _eval_run(args) -> int:
    try:
        systems = parse_systems(args.systems)
    except ValueError as exc:
        print(f"engine eval: {exc}", file=sys.stderr)
        return 2
    if args.split == "test" and not args.final:
        print(
            "engine eval: the test split is used once, at the end of Phase 5; "
            "pass --final only for that run",
            file=sys.stderr,
        )
        return 2
    if args.again is not None and not (args.split == "test" and args.final):
        print("engine eval: --again is only for --split test --final", file=sys.stderr)
        return 2
    if args.again is not None and not args.again.strip():
        print("engine eval: --again needs a reason, in quotes", file=sys.stderr)
        return 2
    runs_dir, reports_dir = output_dirs(args)
    test_run = None
    if args.split == "test":
        before = sorted(reports_dir.glob("*-test.md")) + sorted(runs_dir.glob("*-test.json"))
        if before and args.again is None:
            print(
                f"engine eval: the test split was already run ({before[0]}); it is run once "
                '(decision 5.3). To run it again, give the reason: --again "<reason>", '
                "which the report prints",
                file=sys.stderr,
            )
            return 2
        test_run = (final_run_number(runs_dir, reports_dir), (args.again or "").strip() or None)
    queries = eval_queries(args.queries, args.split)
    if not queries:
        raise QuerySetError(f"no {args.split} queries in {args.queries}")
    needs_server = any(s in API_SYSTEMS for s in systems)
    with _connect() as conn:
        server = server_for(args.base_url, args.skip_build) if needs_server else nullcontext(None)
        with server as url:
            if url:
                check_eval_mode(url)
            runs = run_systems(systems, queries, base_url=url, conn=conn, k=RUN_K)
        for r in runs:
            path = save_run(r, runs_dir)
            print(f"{r.system}: {len(r.results)} queries{latency_line(r)} -> {path}")
        report = _report(conn, runs, queries, test_run)
        target = metrics_path_for(args)
        if report is not None and target is not None:
            qrels, _ = canonical(load_qrels(), alias_map(conn))
            write_metrics(target, metrics_summary(runs, qrels, queries))
            print(f"site metrics: {target}")
    if report is None:
        print(f"no labels for these {args.split} queries yet; report skipped")
        return 0
    reports_dir.mkdir(parents=True, exist_ok=True)
    path = reports_dir / f"{run_stamp(runs[0])}-{args.split}.md"
    path.write_text(report, encoding="utf-8")
    table = report[report.index("## Metrics") :].split("\n## ")[0]
    print(f"\n{table.rstrip()}\n\nreport: {path}")
    return 0


def _report(
    conn, runs: list[Run], queries: list[Query], test_run: tuple[int, str | None] | None = None
) -> str | None:
    """The report, or None when none of these queries has a label yet."""
    live = index_versions(conn)[0]
    if live is not None:
        check_versions(runs, live)
    qrels, orphans = canonical(load_qrels(), alias_map(conn))
    if not any(qrels.get(q.id) for q in queries):
        return None
    top = [k for r in runs for keys in r.results.values() for k in keys[:3]]
    names = place_names(conn, top)
    return build_report(runs, qrels, queries, names, len(orphans), test_run=test_run)


def _connect():
    from engine.config import load_settings
    from engine.db import connect

    return connect(load_settings().database_url)


def _status(conn, queries: list[Query], version: int | None = None) -> LabelStatus:
    aliases = alias_map(conn, version)
    return label_status(load_pool(), load_qrels(), aliases, {q.id for q in queries})


def _print_status(status: LabelStatus, version: int | None = None) -> None:
    where = f"index version {version}" if version is not None else "the live index"
    print(f"pool: {status.pool} places, {status.labeled} labeled, {len(status.pending)} to label")
    if status.missing:
        print(
            f"{status.missing} pooled places are not in {where}; after a refresh, "
            "`engine eval pool` adds the current version's places"
        )
    if status.orphans:
        print(f"{len(status.orphans)} labels match no place in {where} (decision 4.5)")


def _eval_pool(args) -> int:
    queries = eval_queries(QUERIES_PATH)
    with _connect() as conn:
        if args.add_run:
            runs = [load_run(path) for path in args.add_run]
        else:
            with server_for(args.base_url, args.skip_build) as url:
                check_eval_mode(url)
                runs = run_systems(list(SYSTEMS), queries, base_url=url, conn=conn, k=RUN_K)
            for r in runs:
                save_run(r, POOL_RUNS_DIR)
        new = update_pool(POOL_PATH, pool_pairs(runs, args.depth))
        print(f"added {new} new (query, place) pairs from {len(runs)} runs to {POOL_PATH}")
        _print_status(_status(conn, queries, args.index_version), args.index_version)
    return 0


def _eval_label(version: int | None) -> int:
    queries = eval_queries(QUERIES_PATH)
    by_id = {q.id: q for q in queries}
    with _connect() as conn:
        status = _status(conn, queries, version)
        _print_status(status, version)
        items = order_items(status.pending, queries)
        if not items:
            print("nothing to label")
            return 0
        cards: dict[tuple[str, str], PlaceCard] = {}
        for query_id in dict.fromkeys(q for q, _ in items):
            keys = [k for q, k in items if q == query_id]
            for key, card in place_cards(conn, keys, by_id[query_id].text, version).items():
                cards[(query_id, key)] = card
    items = [item for item in items if item in cards]
    stats = run_session(items, queries, cards, terminal_key_reader(), terminal_show, QRELS_PATH)
    left = len(items) - stats.graded
    print(f"\nsaved {stats.graded} labels this session; {left} left (s skips come back next time)")
    return 0


def _eval_check(version: int | None) -> int:
    queries = eval_queries(QUERIES_PATH)
    with _connect() as conn:
        status = _status(conn, queries, version)
    _print_status(status, version)
    for query_id, key in status.orphans[:20]:
        print(f"  orphan label: {query_id} {key}")
    return 0


def _eval_gate(args) -> int:
    labels = load_qrels(args.qrels)
    if not args.lock.exists():
        if any(labels.values()):
            raise QuerySetError(
                "labels exist but eval/queries.yaml isn't frozen, so the gate can't run; "
                "run `engine eval queries freeze` (or `engine index promote` to skip the gate)"
            )
        print("gate skipped: the eval queries aren't frozen yet (engine eval queries freeze)")
        return 0
    queries = eval_queries(QUERIES_PATH, "dev")
    if not any(labels.get(q.id) for q in queries):
        print("gate skipped: no labels for the dev queries yet")
        return 0
    with _connect() as conn:
        live, building = index_versions(conn)
        if building is None or live is None:
            result = run_gate(conn, "", queries, labels, args.max_drop)  # refuses or passes
        else:
            with server_for(args.base_url, args.skip_build) as url:
                check_eval_mode(url)
                result = run_gate(conn, url, queries, labels, args.max_drop, runs_dir=GATE_RUNS_DIR)
    print(
        f"dev nDCG@10 (hybrid) over {result.queries} queries: live version {live} "
        f"{_fmt(result.live)}, new version {building} {_fmt(result.new)}"
    )
    print(
        f"judged@10: live {_fmt(result.live_judged)}, new {_fmt(result.new_judged)}; "
        f"orphan labels: live {result.live_orphans}, new {result.new_orphans}"
    )
    print(f"gate {result.reason}")
    if not result.passed and building is not None:
        print(
            "If the new version's judged@10 is low, its new places are unlabeled: run "
            f"`engine eval pool --add-run {GATE_RUNS_DIR}/hybrid-gate-new-*.json "
            f"--index-version {building}` and `engine eval label --index-version {building}`, "
            "then `engine eval gate` again (see docs/EVAL.md)."
        )
    return 0 if result.passed else 1


def _dev_set(args) -> tuple[list[Query], dict[str, dict[str, int]], Path | None]:
    """The dev queries, the labels, and a temp folder for a smoke run (another query file)
    or None for the real set, which must have dev labels. Test queries are never read."""
    queries = eval_queries(args.queries, "dev")
    if not queries:
        raise QuerySetError(f"no dev queries in {args.queries}")
    labels = load_qrels(args.qrels)
    real = args.queries.resolve() == QUERIES_PATH.resolve()
    if real and not any(labels.get(q.id) for q in queries):
        raise QuerySetError("no labels for the dev queries yet; grade them first (make label)")
    return queries, labels, None if real else Path(tempfile.mkdtemp(prefix="rprr-eval-smoke-"))


STAMP_LEN = len("2026-12-20-120000")


def final_run_number(runs_dir: Path, reports_dir: Path) -> int:
    """Which test-split run the next one is: 1 + the earlier runs, counted by their stamps
    in both the reports and the saved runs (a run whose report was skipped counts)."""
    stamps = {p.name[: -len("-test.md")] for p in reports_dir.glob("*-test.md")}
    stamps |= {p.name[: -len("-test.json")][-STAMP_LEN:] for p in runs_dir.glob("*-test.json")}
    return len(stamps) + 1


def _eval_experiment(args) -> int:
    exp = load_experiment(args.file)
    queries, labels, smoke = _dev_set(args)
    runs_dir = EXPERIMENT_RUNS_DIR if smoke is None else smoke / "runs"
    with _connect() as conn, server_for(args.base_url, args.skip_build) as url:
        check_eval_mode(url)
        result = run_experiment(conn, url, exp, queries, labels, runs_dir)
    print(f"{exp.id}: {exp.question}\n")
    print(format_table(result))
    print(f"\nruns: {runs_dir / exp.id}")
    line = log_line(result)
    if smoke is None:
        update_log(EVAL_MD, line, exp.id)
        print(f"logged in {EVAL_MD}")
    else:
        print(f"log line (a smoke run writes no log):\n{line}")
    print(f"finalists: {', '.join(result.finalists)}")
    if not result.needs_labels:
        return 0
    needs = ", ".join(result.needs_labels)
    if args.pool_finalists:
        pool = POOL_PATH if smoke is None else smoke / "pool.tsv"
        added = update_pool(pool, finalist_pairs(result))
        print(
            f"added {added} new (query, place) pairs from {needs} to {pool}; grade them "
            "(make label), then run this experiment again"
        )
    else:
        print(
            f"judged@10 under 0.9 for {needs}: their unlabeled places count as not relevant. "
            "Run again with --pool-finalists, grade them (make label), then run it once more."
        )
    return 0


def _eval_latency(args) -> int:
    if args.requests < 1:
        print("engine eval: --requests must be 1 or more", file=sys.stderr)
        return 2
    queries = eval_queries(args.queries, "dev")
    if not queries:
        raise QuerySetError(f"no dev queries in {args.queries}")
    requests = latency_requests(queries, args.requests)
    with server_for(args.base_url, args.skip_build) as url:
        # It times hybrid search by asking for it (mode=hybrid), which only a server in eval
        # mode takes: the deployed site refuses it, and its gate, daily budget and rate limit
        # would stop 200 requests anyway (docs/EVAL.md, Latency).
        check_eval_mode(url)
        result = measure(url, requests, args.budget_ms)
    verdict = "over" if result.over_budget else "within"
    print(
        f"warm hybrid latency over {result.n} requests ({len({q.id for q in requests})} dev "
        f"queries, after one warm-up pass): p50 {result.p50:.0f} ms, p95 {result.p95:.0f} ms, "
        f"p99 {result.p99:.0f} ms; p95 is {verdict} the {args.budget_ms:g} ms budget"
    )
    return 1 if result.over_budget else 0


def _eval_tune(args) -> int:
    spec = load_tune(args.file)
    queries, labels, smoke = _dev_set(args)
    runs_dir = EXPERIMENT_RUNS_DIR if smoke is None else smoke / "runs"
    with _connect() as conn, server_for(args.base_url, args.skip_build) as url:
        check_eval_mode(url)
        print(f"{spec.id}: {spec.question} ({spec.mode}, {spec.model})")
        tuned = run_tune(conn, url, spec, queries, labels, runs_dir)
    result, last = tuned.result, tuned.tried[-1].run

    def step(t) -> dict:
        return {
            "score": t.score,
            "judged": t.judged,
            "run": t.run_path.name if t.run_path else None,
        }

    line = tune_log_line(
        spec,
        result,
        tuned.delta,
        date=last.created_at[:10],
        git_sha=last.git_sha,
        queries=tuned.queries,
    )
    out = (args.file.parent if smoke is None else smoke) / f"{args.file.stem}.result.json"
    out.write_text(
        json.dumps(
            {
                "id": spec.id,
                "created_at": last.created_at,
                "git_sha": last.git_sha,
                "index_version": tuned.version,
                "mode": spec.mode,
                "model": spec.model,
                "queries": tuned.queries,
                "min_gain": spec.min_gain,
                "rounds": spec.rounds,
                "fixed": spec.fixed,
                "start": spec.start,
                "start_score": result.start_score,
                "start_run": step(tuned.tried_for(spec.start)),
                "best": result.best,
                "best_score": result.best_score,
                "best_run": step(tuned.tried_for(result.best)),
                "delta_vs_start": asdict(tuned.delta),
                "steps": [
                    {"param": s.param, "value": s.value, "kept": s.kept}
                    | step(tuned.tried_for(s.weights))
                    for s in result.steps
                ],
                "needs_labels": [t.run_path.name for t in tuned.needs_labels if t.run_path],
            },
            indent=1,
            sort_keys=True,
        )
        + "\n",
        encoding="utf-8",
    )
    print(f"\n{line}\n\nresult: {out}\nruns: {runs_dir / spec.id}")
    if smoke is None:
        update_log(EVAL_MD, line, spec.id)
        print(f"logged in {EVAL_MD}")
    print("config/weights.json is unchanged; the freeze (Task 5.6) writes the winning weights")
    needs = ", ".join(t.run.system for t in tuned.needs_labels)
    if needs and args.pool_finalists:
        pool = POOL_PATH if smoke is None else smoke / "pool.tsv"
        added = update_pool(pool, tuned.pairs())
        print(
            f"added {added} new (query, place) pairs from {needs} to {pool}; grade them "
            "(make label), then run the search again"
        )
    elif needs:
        print(
            f"judged@10 under 0.9 for {needs}, among the 3 best weight sets: their unlabeled "
            "places count as not relevant, so the search may have judged them unfairly. Run "
            "again with --pool-finalists, grade them (make label), then run it once more."
        )
    return 0


def _fmt(value: float | None) -> str:
    return "—" if value is None or math.isnan(value) else f"{value:.3f}"


def run(args) -> int:
    try:
        if args.eval_command == "gate":
            return _eval_gate(args)
        if args.eval_command == "run":
            return _eval_run(args)
        if args.eval_command == "experiment":
            return _eval_experiment(args)
        if args.eval_command == "latency":
            return _eval_latency(args)
        if args.eval_command == "tune":
            return _eval_tune(args)
        if args.eval_command == "pool":
            return _eval_pool(args)
        if args.eval_command == "label":
            return _eval_label(args.index_version)
        if args.eval_command == "check":
            return _eval_check(args.index_version)
        if args.eval_command == "queries" and args.queries_command == "check":
            _print_counts(load_queries(args.queries))
            return 0
        if args.eval_command == "queries" and args.queries_command == "freeze":
            queries = load_queries(args.queries)
            digest = freeze(args.queries, args.lock)
            _print_counts(queries)
            print(f"frozen: sha256 {digest[:12]}… written to {args.lock}")
            return 0
    except (QuerySetError, EvalSetupError, EvalRunError, ExperimentFileError, QrelsError) as exc:
        print(f"engine eval: {exc}", file=sys.stderr)
        return 1
    raise ValueError(f"unknown eval command {args.eval_command}")
