"""`engine eval ...`: the eval commands."""

from __future__ import annotations

import argparse
import sys
from contextlib import nullcontext
from pathlib import Path

import numpy as np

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
from engine.eval.systems import (
    API_SYSTEMS,
    RUN_K,
    SYSTEMS,
    EvalRunError,
    EvalSetupError,
    Run,
    check_eval_mode,
    run_systems,
    save_run,
)

RUNS_DIR = EVAL_DIR / "runs"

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
    conn = None
    if any(s not in API_SYSTEMS for s in systems):
        from engine.config import load_settings
        from engine.db import connect

        conn = connect(load_settings().database_url)
    needs_server = any(s in API_SYSTEMS for s in systems)
    try:
        server = server_for(args.base_url, args.skip_build) if needs_server else nullcontext(None)
        with server as url:
            if url:
                check_eval_mode(url)
            runs = run_systems(systems, queries, base_url=url, conn=conn, k=RUN_K)
    finally:
        if conn is not None:
            conn.close()
    for r in runs:
        path = save_run(r, args.runs_dir)
        print(f"{r.system}: {len(r.results)} queries{latency_line(r)} -> {path}")
    return 0


def run(args) -> int:
    try:
        if args.eval_command == "run":
            return _eval_run(args)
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
