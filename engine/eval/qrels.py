"""Relevance labels in eval/qrels/qrels.tsv: one row per grade, the last row wins.

Every row is flushed and synced as it is written, so an interrupted labeling
session loses nothing it finished. Labels are keyed by place key and read
through an alias map (decision 4.5), so a place merged under another source's
key keeps its labels.
"""

from __future__ import annotations

import os
import sys
from datetime import datetime
from pathlib import Path

from engine.eval.queries import EVAL_DIR

QRELS_PATH = EVAL_DIR / "qrels" / "qrels.tsv"
QRELS_HEADER = ("query_id", "place_key", "grade", "labeler", "labeled_at")
LABELER = "owner"  # decision 4.1: every label is the owner's
GRADES = (0, 1, 2, 3)


class QrelsError(ValueError):
    """The labels file can't be read."""


def load_qrels(path: Path = QRELS_PATH) -> dict[str, dict[str, int]]:
    """query id -> place key -> grade. Malformed rows are skipped with a warning."""
    out: dict[str, dict[str, int]] = {}
    if not path.exists():
        return out
    try:
        text = path.read_text(encoding="utf-8-sig")  # a BOM before the header is fine
    except UnicodeDecodeError:
        raise QrelsError(f"{path} is not UTF-8 text; save it as UTF-8") from None
    except OSError as exc:
        raise QrelsError(f"{path} can't be read: {exc.strerror}") from None
    for n, line in enumerate(text.split("\n"), 1):
        if n == 1 and line == "\t".join(QRELS_HEADER):
            continue
        if not line.strip():
            continue
        fields = line.split("\t")
        if (
            len(fields) != len(QRELS_HEADER)
            or not fields[0]
            or not fields[1]
            or fields[2] not in {str(g) for g in GRADES}
        ):
            print(f"warning: {path}: skipped line {n} (not a complete row)", file=sys.stderr)
            continue
        out.setdefault(fields[0], {})[fields[1]] = int(fields[2])
    return out


def append_label(
    path: Path,
    query_id: str,
    place_key: str,
    grade: int,
    labeler: str = LABELER,
    now: datetime | None = None,
) -> None:
    if grade not in GRADES:
        raise ValueError(f"grade must be 0-3, not {grade!r}")
    for value in (query_id, place_key, labeler):
        if not value or "\t" in value or "\n" in value:
            raise ValueError(f"bad label field {value!r}")
    when = (now or datetime.now().astimezone()).isoformat(timespec="seconds")
    path.parent.mkdir(parents=True, exist_ok=True)
    prefix = ""
    if not path.exists() or path.stat().st_size == 0:
        prefix = "\t".join(QRELS_HEADER) + "\n"
    else:
        with path.open("rb") as f:
            f.seek(-1, os.SEEK_END)
            if f.read(1) != b"\n":
                prefix = "\n"  # a torn last line stays on its own line and is skipped
    row = "\t".join([query_id, place_key, str(grade), labeler, when]) + "\n"
    with path.open("a", encoding="utf-8") as f:
        f.write(prefix + row)
        f.flush()
        os.fsync(f.fileno())


def canonical(
    qrels: dict[str, dict[str, int]], alias_map: dict[str, str]
) -> tuple[dict[str, dict[str, int]], list[tuple[str, str]]]:
    """Map labeled keys to current place keys; returns (mapped, orphans).

    Keys that land on the same place keep the highest grade. Orphans are labels
    whose key matches no place of the version, sorted.
    """
    mapped: dict[str, dict[str, int]] = {}
    orphans: list[tuple[str, str]] = []
    for query_id, grades in qrels.items():
        for key, grade in grades.items():
            target = alias_map.get(key)
            if target is None:
                orphans.append((query_id, key))
                continue
            current = mapped.setdefault(query_id, {})
            current[target] = max(grade, current.get(target, grade))
    return mapped, sorted(orphans)
