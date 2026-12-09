"""The label pool: each system's top places per query, kept in eval/pool.tsv.

The pool only grows. Phase 5 adds the top places of each new system, and only the
places nobody has labeled yet are asked about.
"""

from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path

from engine.eval.qrels import canonical
from engine.eval.queries import EVAL_DIR
from engine.eval.systems import Run

POOL_PATH = EVAL_DIR / "pool.tsv"
POOL_DEPTH = 10  # decision 4.4
HEADER = "query_id\tplace_key"


def pool_pairs(runs: list[Run], depth: int = POOL_DEPTH) -> set[tuple[str, str]]:
    return {
        (query_id, key)
        for run in runs
        for query_id, keys in run.results.items()
        for key in keys[:depth]
    }


def load_pool(path: Path = POOL_PATH) -> set[tuple[str, str]]:
    if not path.exists():
        return set()
    pairs = set()
    lines = path.read_text(encoding="utf-8-sig").splitlines()
    for line in lines[1:] if lines and lines[0] == HEADER else lines:
        fields = line.split("\t")
        if len(fields) == 2 and all(fields):
            pairs.add((fields[0], fields[1]))
    return pairs


def update_pool(path: Path, pairs: set[tuple[str, str]]) -> int:
    """Union with the pool on disk, written sorted; returns how many pairs were new."""
    existing = load_pool(path)
    merged = existing | pairs
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp")
    tmp.write_text(
        HEADER + "\n" + "".join(f"{q}\t{k}\n" for q, k in sorted(merged)), encoding="utf-8"
    )
    os.replace(tmp, path)
    return len(merged) - len(existing)


def pending(pool: set[tuple[str, str]], qrels: dict[str, dict[str, int]]) -> list[tuple[str, str]]:
    """Pool pairs without a label, sorted."""
    return sorted((q, k) for q, k in pool if k not in qrels.get(q, {}))


@dataclass(frozen=True)
class LabelStatus:
    pool: int  # pool places of the current queries that exist in the live version
    labeled: int
    pending: list[tuple[str, str]]  # (query id, current place key), sorted
    missing: int  # pool places no longer in the live version
    orphans: list[tuple[str, str]]  # labels that match no place of the live version


def label_status(
    pool: set[tuple[str, str]],
    qrels: dict[str, dict[str, int]],
    aliases: dict[str, str],
    query_ids: set[str],
) -> LabelStatus:
    """Pool and labels, both mapped to the live version's place keys."""
    current = {(q, k) for q, k in pool if q in query_ids}
    mapped_pool = {(q, aliases[k]) for q, k in current if k in aliases}
    missing = sum(1 for _, k in current if k not in aliases)
    mapped_qrels, orphans = canonical(qrels, aliases)
    todo = pending(mapped_pool, mapped_qrels)
    return LabelStatus(
        pool=len(mapped_pool),
        labeled=len(mapped_pool) - len(todo),
        pending=todo,
        missing=missing,
        orphans=orphans,
    )
