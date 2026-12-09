"""`engine eval ...`: the eval commands."""

from __future__ import annotations

import argparse
import sys
from contextlib import nullcontext
from pathlib import Path

import numpy as np

from engine.eval.gate import MAX_DROP, index_versions, run_gate
from engine.eval.label import order_items, run_session, terminal_key_reader, terminal_show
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
from engine.eval.qrels import QRELS_PATH, canonical, load_qrels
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
from engine.eval.report import build_report
from engine.eval.systems import (
    API_SYSTEMS,
    RUN_K,
    SYSTEMS,
    EvalRunError,
    EvalSetupError,
    Run,
    check_eval_mode,
    load_run,
    run_systems,
    save_run,
)

RUNS_DIR = EVAL_DIR / "runs"
REPORTS_DIR = EVAL_DIR / "reports"
POOL_RUNS_DIR = RUNS_DIR / "pool"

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
    run.add_argument("--base-url", help="use a running server started with EVAL_MODE=1")
    run.add_argument(
        "--skip-build", action="store_true", help="reuse the last npm run build in web/"
    )
    # Smoke tests: another query file skips the lock and split-size checks.
    run.add_argument("--queries", type=Path, default=QUERIES_PATH, help=argparse.SUPPRESS)
    run.add_argument("--runs-dir", type=Path, default=RUNS_DIR, help=argparse.SUPPRESS)
    run.add_argument("--reports-dir", type=Path, default=REPORTS_DIR, help=argparse.SUPPRESS)
    pool = ev_commands.add_parser(
        "pool", help="add each system's top places per query to eval/pool.tsv (no metrics)"
    )
    pool.add_argument("--depth", type=int, default=POOL_DEPTH, help="top places per system")
    pool.add_argument(
        "--add-run", type=Path, nargs="+", metavar="FILE", help="pool these saved runs instead"
    )
    pool.add_argument("--base-url", help="use a running server started with EVAL_MODE=1")
    pool.add_argument("--skip-build", action="store_true", help="reuse the last npm run build")
    ev_commands.add_parser("label", help="grade pooled places in the terminal (resumable)")
    ev_commands.add_parser("check", help="pool size, labeled, pending and orphan labels")
    gate = ev_commands.add_parser(
        "gate", help="compare the building index version with the live one on dev nDCG@10"
    )
    gate.add_argument("--max-drop", type=float, default=MAX_DROP, help="default 0.02")
    gate.add_argument("--base-url", help="use a running server started with EVAL_MODE=1")
    gate.add_argument("--skip-build", action="store_true", help="reuse the last npm run build")
    gate.add_argument("--lock", type=Path, default=LOCK_PATH, help=argparse.SUPPRESS)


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
            path = save_run(r, args.runs_dir)
            print(f"{r.system}: {len(r.results)} queries{latency_line(r)} -> {path}")
        report = _report(conn, runs, queries)
    if report is None:
        print(f"no labels for these {args.split} queries yet; report skipped")
        return 0
    args.reports_dir.mkdir(parents=True, exist_ok=True)
    path = args.reports_dir / f"{runs[0].created_at[:10]}-{args.split}.md"
    path.write_text(report, encoding="utf-8")
    table = report[report.index("## Metrics") :].split("\n## ")[0]
    print(f"\n{table.rstrip()}\n\nreport: {path}")
    return 0


def _report(conn, runs: list[Run], queries: list[Query]) -> str | None:
    """The report, or None when none of these queries has a label yet."""
    qrels, orphans = canonical(load_qrels(), alias_map(conn))
    if not any(qrels.get(q.id) for q in queries):
        return None
    top = [k for r in runs for keys in r.results.values() for k in keys[:3]]
    return build_report(runs, qrels, queries, place_names(conn, top), len(orphans))


def _connect():
    from engine.config import load_settings
    from engine.db import connect

    return connect(load_settings().database_url)


def _status(conn, queries: list[Query]) -> LabelStatus:
    return label_status(load_pool(), load_qrels(), alias_map(conn), {q.id for q in queries})


def _print_status(status: LabelStatus) -> None:
    print(f"pool: {status.pool} places, {status.labeled} labeled, {len(status.pending)} to label")
    if status.missing:
        print(f"{status.missing} pooled places are no longer in the live index")
    if status.orphans:
        print(f"{len(status.orphans)} labels match no place in the live index (decision 4.5)")


def _eval_pool(args) -> int:
    if args.depth < 1:
        print("engine eval: --depth must be 1 or more", file=sys.stderr)
        return 2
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
        _print_status(_status(conn, queries))
    return 0


def _eval_label() -> int:
    queries = eval_queries(QUERIES_PATH)
    by_id = {q.id: q for q in queries}
    with _connect() as conn:
        status = _status(conn, queries)
        _print_status(status)
        items = order_items(status.pending, queries)
        if not items:
            print("nothing to label")
            return 0
        cards: dict[tuple[str, str], PlaceCard] = {}
        for query_id in dict.fromkeys(q for q, _ in items):
            keys = [k for q, k in items if q == query_id]
            for key, card in place_cards(conn, keys, by_id[query_id].text).items():
                cards[(query_id, key)] = card
    items = [item for item in items if item in cards]
    stats = run_session(items, queries, cards, terminal_key_reader(), terminal_show, QRELS_PATH)
    left = len(items) - stats.graded
    print(f"\nsaved {stats.graded} labels this session; {left} left (s skips come back next time)")
    return 0


def _eval_check() -> int:
    queries = eval_queries(QUERIES_PATH)
    with _connect() as conn:
        status = _status(conn, queries)
    _print_status(status)
    for query_id, key in status.orphans[:20]:
        print(f"  orphan label: {query_id} {key}")
    return 0


def _eval_gate(args) -> int:
    if not args.lock.exists():
        print("gate skipped: the eval queries aren't frozen yet (engine eval queries freeze)")
        return 0
    queries = eval_queries(QUERIES_PATH, "dev")
    labels = load_qrels()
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
                result = run_gate(conn, url, queries, labels, args.max_drop)
    print(
        f"dev nDCG@10 (hybrid): live version {live} {_fmt(result.live)}, "
        f"new version {building} {_fmt(result.new)}"
    )
    print(f"gate {result.reason}")
    return 0 if result.passed else 1


def _fmt(value: float | None) -> str:
    return "—" if value is None else f"{value:.3f}"


def run(args) -> int:
    try:
        if args.eval_command == "gate":
            return _eval_gate(args)
        if args.eval_command == "run":
            return _eval_run(args)
        if args.eval_command == "pool":
            return _eval_pool(args)
        if args.eval_command == "label":
            return _eval_label()
        if args.eval_command == "check":
            return _eval_check()
        if args.eval_command == "queries" and args.queries_command == "check":
            _print_counts(load_queries(args.queries))
            return 0
        if args.eval_command == "queries" and args.queries_command == "freeze":
            queries = load_queries(args.queries)
            digest = freeze(args.queries, args.lock)
            _print_counts(queries)
            print(f"frozen: sha256 {digest[:12]}… written to {args.lock}")
            return 0
    except (QuerySetError, EvalSetupError, EvalRunError) as exc:
        print(f"engine eval: {exc}", file=sys.stderr)
        return 1
    raise ValueError(f"unknown eval command {args.eval_command}")
