"""`engine eval ...`: the eval commands."""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

from engine.eval.queries import (
    INTENTS,
    LOCK_PATH,
    QUERIES_PATH,
    SPLITS,
    QuerySetError,
    freeze,
    intent_counts,
    load_queries,
)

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


def run(args) -> int:
    try:
        if args.eval_command == "queries" and args.queries_command == "check":
            _print_counts(load_queries(args.queries))
            return 0
        if args.eval_command == "queries" and args.queries_command == "freeze":
            queries = load_queries(args.queries)
            digest = freeze(args.queries, args.lock)
            _print_counts(queries)
            print(f"frozen: sha256 {digest[:12]}… written to {args.lock}")
            return 0
    except QuerySetError as exc:
        print(f"engine eval: {exc}", file=sys.stderr)
        return 1
    raise ValueError(f"unknown eval command {args.eval_command}")
