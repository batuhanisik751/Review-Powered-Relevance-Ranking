"""Task 5.4: a coordinate search over the ranking weights, on the dev split.

Starting from config/weights.json (plus any settings earlier experiments fixed), it tries
each listed value of one setting at a time and keeps the best one only when it raises dev
nDCG@10 by at least min_gain, so 40 dev queries can't talk it into noise. It repeats for
a bounded number of rounds. The result is written next to the tune file and logged; it is
never written to config/weights.json, which changes only at the Phase 5 freeze.
"""

from __future__ import annotations

import json
import math
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path

import yaml

from engine.config import REPO_ROOT, load_json_config
from engine.eval.experiments import (
    CHOICES,
    NAME,
    ExperimentFileError,
    same_kind,
    weight_problems,
)
from engine.eval.metrics import Delta
from engine.eval.systems import API_SYSTEMS, merge_weights

TUNE_KEYS = {
    "id",
    "task",
    "question",
    "mode",
    "model",
    "start",
    "fixed",
    "min_gain",
    "rounds",
    "params",
}
DEFAULT_START = "config/weights.json"


@dataclass(frozen=True)
class Step:
    param: str
    value: object
    score: float
    kept: bool


@dataclass(frozen=True)
class TuneResult:
    best: dict
    best_score: float
    start_score: float
    steps: list[Step]


@dataclass(frozen=True)
class TuneSpec:
    id: str
    task: str
    question: str
    mode: str
    model: str
    start: dict  # the start file's weights (notes dropped) with fixed applied
    fixed: dict  # settings earlier experiments decided, held as they are
    min_gain: float
    rounds: int
    params: dict[str, list]  # setting ("area.dist" for the area's) -> values to try


def get_param(weights: dict, name: str):
    head, _, sub = name.partition(".")
    return weights[head][sub] if sub else weights[name]


def set_param(weights: dict, name: str, value) -> dict:
    """A copy of weights with one setting changed ("area.dist" sets weights["area"]["dist"])."""
    head, _, sub = name.partition(".")
    return merge_weights(weights, {head: {sub: value}} if sub else {name: value})


def _key(weights: dict) -> str:
    return json.dumps(weights, sort_keys=True)


def coordinate_search(
    score: Callable[[dict], float],
    start: dict,
    params: dict[str, list],
    min_gain: float,
    rounds: int,
) -> TuneResult:
    """For each setting in turn, try its values with the others held, and keep the best
    value only if it beats the current score by at least min_gain. Stops after rounds
    passes, or after a pass that keeps nothing. Each weights set is scored once."""
    if rounds < 1:
        raise ValueError("rounds must be 1 or more")
    scores: dict[str, float] = {}

    def scored(weights: dict) -> float:
        key = _key(weights)
        if key not in scores:
            scores[key] = score(weights)
        return scores[key]

    best = merge_weights(start)
    best_score = start_score = scored(best)
    steps: list[Step] = []
    for _ in range(rounds):
        kept_any = False
        for name, values in params.items():
            current = get_param(best, name)
            tried = []
            for value in values:
                if value == current:
                    continue
                candidate = set_param(best, name, value)
                tried.append((value, scored(candidate), candidate))
            winner = max(
                tried, key=lambda t: t[1] if not math.isnan(t[1]) else -math.inf, default=None
            )
            keep = winner is not None and winner[1] >= best_score + min_gain
            for value, value_score, _ in tried:
                steps.append(Step(name, value, value_score, keep and value == winner[0]))
            if keep:
                best, best_score = winner[2], winner[1]
                kept_any = True
        if not kept_any:
            break
    return TuneResult(best, best_score, start_score, steps)


def _without_notes(weights: dict) -> dict:
    return {
        k: _without_notes(v) if isinstance(v, dict) else v
        for k, v in weights.items()
        if not k.endswith("note")
    }


def load_tune(path: Path) -> TuneSpec:
    """Read and check a tune file; ExperimentFileError lists every problem."""
    raw = yaml.safe_load(Path(path).read_text(encoding="utf-8"))
    if not isinstance(raw, dict):
        raise ExperimentFileError(f"{path}: a tune file is a mapping (id, task, ...)")
    models = load_json_config("models")
    config = _without_notes(load_json_config("weights"))
    problems = [f"unknown key {k!r}" for k in sorted(set(raw) - TUNE_KEYS)]
    problems += [f"missing {k!r}" for k in ("id", "task", "question", "params") if k not in raw]
    exp_id, task, question = raw.get("id"), raw.get("task"), raw.get("question")
    if "id" in raw and not (isinstance(exp_id, str) and NAME.fullmatch(exp_id)):
        problems.append("id must be lower-case letters, digits, '.', '-' or '_'")
    if "task" in raw and task != "5.4":
        problems.append("task must be '5.4'")
    if "question" in raw and not (isinstance(question, str) and question.strip()):
        problems.append("question must be text")
    mode = raw.get("mode", "hybrid")
    if mode not in API_SYSTEMS:
        problems.append(f"mode {mode!r} is not one of {', '.join(API_SYSTEMS)}")
    model = raw.get("model", models["default"])
    if model not in {m["key"] for m in models["models"]}:
        problems.append(f"model {model!r} is not in config/models.json")
    start_path = REPO_ROOT / str(raw.get("start", DEFAULT_START))
    start = config
    if not start_path.is_file():
        problems.append(f"start {raw.get('start')!r} is not a file in the repo")
    else:
        loaded = json.loads(start_path.read_text(encoding="utf-8"))
        start = _without_notes(loaded) if isinstance(loaded, dict) else config
    fixed = raw.get("fixed") or {}
    problems += weight_problems(fixed, "fixed")
    min_gain = raw.get("min_gain", 0.01)
    if isinstance(min_gain, bool) or not isinstance(min_gain, int | float) or min_gain < 0:
        problems.append("min_gain must be a number >= 0")
    rounds = raw.get("rounds", 2)
    if isinstance(rounds, bool) or not isinstance(rounds, int) or rounds < 1:
        problems.append("rounds must be a whole number >= 1")
    params = raw.get("params") or {}
    if not isinstance(params, dict):
        problems.append("params must be a mapping of setting -> values")
        params = {}
    for name, values in params.items():
        where = f"params.{name}"
        head, _, sub = str(name).partition(".")
        default = config.get(head)
        if sub:
            default = default.get(sub) if isinstance(default, dict) else None
        if default is None or isinstance(default, dict):
            problems.append(f"{where} is not a setting in config/weights.json")
            continue
        if not isinstance(values, list) or not values:
            problems.append(f"{where} must be a non-empty list of values")
            continue
        for value in values:
            if not same_kind(value, default):
                problems.append(f"{where}: {value!r} must be like {default!r}")
            elif name in CHOICES and value not in CHOICES[name]:
                problems.append(f"{where}: {value!r} is not one of {', '.join(CHOICES[name])}")
    if problems:
        raise ExperimentFileError(f"{path}:\n  " + "\n  ".join(problems))
    return TuneSpec(
        exp_id,
        task,
        question.strip(),
        mode,
        model,
        merge_weights(start, fixed),
        fixed,
        float(min_gain),
        rounds,
        params,
    )


def _fmt(value: float) -> str:
    return "—" if math.isnan(value) else f"{value:.3f}"


def changes(start: dict, best: dict, prefix: str = "") -> list[str]:
    """'name old → new' for every setting that differs."""
    out = []
    for key, value in best.items():
        name = f"{prefix}{key}"
        if isinstance(value, dict):
            out += changes(start.get(key, {}), value, f"{name}.")
        elif start.get(key) != value:
            out.append(f"{name} {start.get(key)} → {value}")
    return out


def tune_log_line(
    spec: TuneSpec,
    result: TuneResult,
    delta: Delta,
    *,
    date: str,
    git_sha: str,
    queries: int,
) -> str:
    """One line for docs/EVAL.md's experiment log."""
    changed = ", ".join(changes(spec.start, result.best)) or "none"
    if math.isnan(delta.delta):
        paired = "Δ —"
    else:
        paired = (
            f"Δ {delta.delta:+.3f} [{delta.ci_low:+.3f}, {delta.ci_high:+.3f}], p {delta.p:.2f}"
        )
    return (
        f"- **{spec.id}** (Task {spec.task}, {date}, git {git_sha}, {queries} dev queries): "
        f"{spec.question} {spec.mode} nDCG@10 {_fmt(result.start_score)} at the start → "
        f"{_fmt(result.best_score)} ({paired}); changed: {changed}. Kept only gains of at least "
        f"{spec.min_gain}; not in config/weights.json until the freeze."
    )
