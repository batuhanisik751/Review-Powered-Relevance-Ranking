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
from dataclasses import dataclass, field
from pathlib import Path

from engine.config import REPO_ROOT, load_json_config
from engine.eval.experiments import (
    FINALISTS,
    JUDGED_MIN,
    NAME,
    ExperimentFileError,
    value_problem,
    version_for,
    weight_problems,
)
from engine.eval.metrics import Delta, paired_bootstrap, per_query
from engine.eval.places import alias_map
from engine.eval.pool import POOL_DEPTH
from engine.eval.qrels import canonical
from engine.eval.queries import Query, QuerySetError
from engine.eval.systems import API_SYSTEMS, RUN_K, Run, merge_weights, run_api, save_run
from engine.eval.yamlfile import read_yaml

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
    weights: dict = field(default_factory=dict, compare=False)  # the weights set tried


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
            for value, value_score, candidate in tried:
                kept = keep and value == winner[0]
                steps.append(Step(name, value, value_score, kept, candidate))
            if keep:
                best, best_score = winner[2], winner[1]
                kept_any = True
        if not kept_any:
            break
    return TuneResult(best, best_score, start_score, steps)


@dataclass(frozen=True)
class Tried:
    """One weights set the search scored: dev nDCG@10, mean judged@10 and its saved run."""

    weights: dict
    score: float
    judged: float
    run: Run
    run_path: Path | None


@dataclass(frozen=True)
class TuneRun:
    spec: TuneSpec
    version: int
    result: TuneResult
    delta: Delta  # best vs start, paired over the queries both can score
    queries: int
    tried: list[Tried]  # in the order they were scored

    def tried_for(self, weights: dict) -> Tried:
        return next(t for t in self.tried if _key(t.weights) == _key(weights))

    @property
    def needs_labels(self) -> list[Tried]:
        """Decision 5.4: of the FINALISTS best-scoring weight sets, those whose top 10s are
        less than JUDGED_MIN labeled, since unlabeled places count as not relevant."""
        ranked = sorted(self.tried, key=lambda t: -t.score if not math.isnan(t.score) else math.inf)
        return [t for t in ranked[:FINALISTS] if not t.judged >= JUDGED_MIN]

    def pairs(self, depth: int = POOL_DEPTH) -> set[tuple[str, str]]:
        """(query id, place key) of the top depth places of each set that needs labels."""
        pairs = set()
        for t in self.needs_labels:
            for query_id, keys in t.run.results.items():
                pairs.update((query_id, k) for k in list(dict.fromkeys(keys))[:depth])
        return pairs


def _mean(values) -> float:
    values = [v for v in values if v is not None]
    return sum(values) / len(values) if values else math.nan


def run_tune(
    conn,
    base_url: str,
    spec: TuneSpec,
    queries: list[Query],
    labels: dict[str, dict[str, int]],
    runs_dir: Path | None = None,
) -> TuneRun:
    """The coordinate search on the dev queries (never the test split), through the search
    API on the model's index version, scored with that version's alias map. Every weights
    set's run is saved to runs_dir/<id>/ (w01, w02, ... in the order they were tried)."""
    dev = [q for q in queries if q.split == "dev"]
    if not dev:
        raise QuerySetError("no dev queries to tune on")
    version = version_for(conn, spec.model)
    mapped, _ = canonical(labels, alias_map(conn, version))
    qrels = {q: g for q, g in mapped.items() if q in {d.id for d in dev}}
    tried: list[Tried] = []
    ndcg_by: dict[str, dict[str, float]] = {}

    def score(weights: dict) -> float:
        run = run_api(
            base_url,
            spec.mode,
            dev,
            RUN_K,
            index_version=version,
            weights=weights,
            model=spec.model,
        )
        run.system = f"w{len(tried) + 1:02d}"
        run.config["experiment"] = spec.id
        path = save_run(run, runs_dir / spec.id) if runs_dir is not None else None
        values = per_query(run.results, qrels)
        ndcg_by[_key(weights)] = values["ndcg@10"]
        mean = _mean(values["ndcg@10"].values())
        judged = _mean(values["judged@10"].values())
        tried.append(Tried(weights, mean, judged, run, path))
        print(f"  {run.system}: dev nDCG@10 {_fmt(mean)}, judged@10 {_fmt(judged)}", flush=True)
        return mean

    result = coordinate_search(score, spec.start, spec.params, spec.min_gain, spec.rounds)
    start, best = ndcg_by[_key(spec.start)], ndcg_by[_key(result.best)]
    common = sorted(set(start) & set(best))
    delta = paired_bootstrap([best[q] for q in common], [start[q] for q in common])
    return TuneRun(spec, version, result, delta, len(start), tried)


def _without_notes(weights: dict) -> dict:
    return {
        k: _without_notes(v) if isinstance(v, dict) else v
        for k, v in weights.items()
        if not k.endswith("note")
    }


def load_tune(path: Path) -> TuneSpec:
    """Read and check a tune file; ExperimentFileError lists every problem."""
    raw = read_yaml(path, ExperimentFileError)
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
    if not isinstance(mode, str) or mode not in API_SYSTEMS:
        problems.append(f"mode {mode!r} is not one of {', '.join(API_SYSTEMS)}")
    model = raw.get("model", models["default"])
    if not isinstance(model, str) or model not in {m["key"] for m in models["models"]}:
        problems.append(f"model {model!r} is not in config/models.json")
    start_name = str(raw.get("start", DEFAULT_START))
    start_path = (REPO_ROOT / start_name).resolve()
    start = config
    if not start_path.is_relative_to(REPO_ROOT.resolve()) or not start_path.is_file():
        problems.append(f"start {raw.get('start')!r} is not a file in the repo")
    else:
        try:
            loaded = json.loads(start_path.read_text(encoding="utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError):
            loaded = None
        if not isinstance(loaded, dict):
            problems.append(f"start {start_name}: not a JSON object of weights")
        else:
            start_problems = weight_problems(_without_notes(loaded), f"start {start_name}")
            problems += [p.replace(": weights.", ": ", 1) for p in start_problems]
            if not start_problems:
                start = _without_notes(loaded)
    fixed = raw.get("fixed") or {}
    problems += weight_problems(fixed, "fixed")
    min_gain = raw.get("min_gain", 0.01)
    if (
        isinstance(min_gain, bool)
        or not isinstance(min_gain, int | float)
        or not (math.isfinite(min_gain) and min_gain >= 0)
    ):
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
            if why := value_problem(sub or head, value, default):
                problems.append(f"{where}: {value!r} {why}")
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
