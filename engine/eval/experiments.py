"""Phase 5 experiments: variants of the search, scored on the dev split.

An experiment file (eval/experiments/*.yaml) names a question and its variants, the first
being the control. Each variant is a search mode, an embedding model and overrides of
config/weights.json. Every variant runs on the dev queries through the eval server's API,
on the index version built with its model; its nDCG@10 is compared with the control's by
a paired bootstrap. The best few are the finalists; a finalist whose top 10s hold many
unlabeled places (judged@10 under 0.9) needs those places graded before it's trusted
(decision 5.4).
"""

from __future__ import annotations

import math
import re
from dataclasses import dataclass
from pathlib import Path

import numpy as np

from engine.config import REPO_ROOT, load_json_config
from engine.eval.metrics import Delta, Summary, bootstrap, paired_bootstrap, per_query
from engine.eval.places import alias_map
from engine.eval.pool import POOL_DEPTH
from engine.eval.qrels import canonical
from engine.eval.queries import EVAL_DIR, Query, QuerySetError
from engine.eval.systems import API_SYSTEMS, RUN_K, EvalSetupError, Run, run_api, save_run
from engine.eval.yamlfile import read_yaml

EXPERIMENTS_DIR = EVAL_DIR / "experiments"
EXPERIMENT_RUNS_DIR = EVAL_DIR / "runs" / "experiments"
EVAL_MD = REPO_ROOT / "docs" / "EVAL.md"
LOG_START = "<!-- experiments:start -->"
LOG_END = "<!-- experiments:end -->"
LOG_EMPTY = "_None yet._"
FINALISTS = 3
JUDGED_MIN = 0.9  # decision 5.4: below this a finalist's new places get labeled
NAME = re.compile(r"[a-z0-9][a-z0-9_.-]*")
FILE_KEYS = {"id", "task", "question", "variants"}
# The settings that take a word, and the words the search API accepts.
CHOICES = {"chunkAggregation": ("best", "mean3"), "decayShape": ("exp", "linear", "gauss")}
VARIANT_KEYS = {"name", "mode", "model", "weights"}


class ExperimentFileError(ValueError):
    """An experiment file has problems; the message lists all of them."""


@dataclass(frozen=True)
class Variant:
    name: str
    mode: str  # lexical, dense or hybrid
    model: str  # config/models.json key; the index version built with it answers
    weights: dict  # overrides of config/weights.json, as the API's weights parameter


@dataclass(frozen=True)
class Experiment:
    id: str  # e.g. 5.1-models; names the runs folder and the log line
    task: str  # the PLAN task, e.g. 5.1
    question: str
    variants: tuple[Variant, ...]  # the first is the control


@dataclass(frozen=True)
class VariantRun:
    variant: Variant
    version: int
    run: Run
    qrels: dict[str, dict[str, int]]  # labels read through this version's alias map


@dataclass(frozen=True)
class VariantResult:
    variant: Variant
    version: int
    run: Run
    ndcg: Summary
    delta: Delta | None  # paired, against the control; None for the control
    judged: float | None  # mean judged@10
    p95_ms: float | None


@dataclass(frozen=True)
class ExperimentResult:
    experiment: Experiment
    variants: list[VariantResult]
    queries: int  # dev queries the control could be scored on
    finalists: list[str]  # the top FINALISTS by nDCG@10, best first
    needs_labels: list[str]  # finalists with judged@10 under JUDGED_MIN


def value_problem(name: str, value, default) -> str | None:
    """Why the search API would refuse `value` for the setting `name` (web/lib/search/
    search.ts checkWeights), or None. `default` is the setting's config/weights.json value."""
    if not same_kind(value, default):
        return f"must be like {default!r}"
    if name in CHOICES:
        return None if value in CHOICES[name] else f"must be one of {', '.join(CHOICES[name])}"
    if isinstance(default, int | float) and not isinstance(default, bool):
        if name == "rrfK" and not (math.isfinite(value) and value >= 1 and value == int(value)):
            return "must be a whole number >= 1"
        if not (math.isfinite(value) and value >= 0):
            return "must be a number >= 0"
    return None


def weight_problems(weights, where: str) -> list[str]:
    """Keys must be config/weights.json's (notes aside), each value one the API takes."""
    if not isinstance(weights, dict):
        return [f"{where}: weights must be a mapping"]
    config = load_json_config("weights")
    problems = []
    for key, value in weights.items():
        if not isinstance(key, str):
            problems.append(f"{where}: weights key {key!r} must be text")
            continue
        default = config.get(key)
        if key.endswith("note") or default is None:
            problems.append(f"{where}: weights.{key} is not in config/weights.json")
        elif isinstance(default, dict):
            if not isinstance(value, dict):
                problems.append(f"{where}: weights.{key} must be a mapping")
                continue
            for sub, sub_value in value.items():
                if not isinstance(sub, str) or sub.endswith("note") or sub not in default:
                    problems.append(f"{where}: weights.{key}.{sub} is not in config/weights.json")
                elif why := value_problem(sub, sub_value, default[sub]):
                    problems.append(f"{where}: weights.{key}.{sub} {why}")
        elif why := value_problem(key, value, default):
            problems.append(f"{where}: weights.{key} {why}")
    return problems


def same_kind(value, default) -> bool:
    if isinstance(default, bool) or isinstance(value, bool):
        return type(value) is type(default)
    if isinstance(default, int | float):
        return isinstance(value, int | float)
    return isinstance(value, type(default))


def load_experiment(path: Path) -> Experiment:
    """Read and check an experiment file; ExperimentFileError lists every problem."""
    raw = read_yaml(path, ExperimentFileError)
    if not isinstance(raw, dict):
        raise ExperimentFileError(f"{path}: an experiment file is a mapping (id, task, ...)")
    models = load_json_config("models")
    model_keys = {m["key"] for m in models["models"]}
    problems = [f"unknown key {k!r}" for k in sorted(set(raw) - FILE_KEYS)]
    for key in sorted(FILE_KEYS - set(raw)):
        problems.append(f"missing {key!r}")
    exp_id = raw.get("id")
    if "id" in raw and not (isinstance(exp_id, str) and NAME.fullmatch(exp_id)):
        problems.append("id must be lower-case letters, digits, '.', '-' or '_'")
    task = raw.get("task")
    if "task" in raw and not (isinstance(task, str) and re.fullmatch(r"5\.[0-9]", task)):
        problems.append("task must be a Phase 5 task in quotes, such as '5.1'")
    question = raw.get("question")
    if "question" in raw and not (isinstance(question, str) and question.strip()):
        problems.append("question must be text")
    variants: list[Variant] = []
    raw_variants = raw.get("variants") or []
    if not isinstance(raw_variants, list):
        problems.append("variants must be a list")
        raw_variants = []
    seen: set[str] = set()
    for i, item in enumerate(raw_variants, 1):
        where = f"variant {i}"
        if not isinstance(item, dict):
            problems.append(f"{where}: must be a mapping")
            continue
        problems += [f"{where}: unknown key {k!r}" for k in sorted(set(item) - VARIANT_KEYS)]
        name = item.get("name")
        if not (isinstance(name, str) and NAME.fullmatch(name)):
            problems.append(f"{where}: name must be lower-case letters, digits, '.', '-' or '_'")
        elif name in seen:
            problems.append(f"{where}: duplicate name {name!r}")
        else:
            seen.add(name)
            where = f"variant {name!r}"
        mode = item.get("mode")
        if not isinstance(mode, str) or mode not in API_SYSTEMS:
            problems.append(f"{where}: mode {mode!r} is not one of {', '.join(API_SYSTEMS)}")
        model = item.get("model", models["default"])
        if not isinstance(model, str) or model not in model_keys:
            problems.append(f"{where}: model {model!r} is not in config/models.json")
        weights = item.get("weights") or {}
        problems += weight_problems(weights, where)
        variants.append(Variant(str(name), str(mode), str(model), weights))
    if len(raw_variants) < 2:
        problems.append("an experiment needs at least 2 variants (the first is the control)")
    if problems:
        raise ExperimentFileError(f"{path}:\n  " + "\n  ".join(problems))
    return Experiment(exp_id, task, question.strip(), tuple(variants))


def version_for(conn, model: str) -> int:
    """The index version to run a model's variants on: the live version if it was built
    with the model, else the newest experiment version built with it. That one must come
    from the same snapshots as the live version, so the model is the only difference."""
    live = conn.execute(
        "select id, embed_model, sources -> 'snapshots', sources ->> 'city' "
        "from index_version where status = 'live'"
    ).fetchone()
    if live is None:
        raise EvalSetupError("no live index version; run engine index build first")
    live_id, live_model, live_snapshots, city = live
    if live_model == model:
        return int(live_id)
    row = conn.execute(
        "select id, sources -> 'snapshots' from index_version "
        "where status = 'experiment' and embed_model = %s order by id desc limit 1",
        (model,),
    ).fetchone()
    build = f"uv run engine index build --city {city or '<city>'} --model {model} --experiment"
    if row is None:
        raise EvalSetupError(f"no index version uses {model}; build one: {build}")
    if row[1] != live_snapshots:
        raise EvalSetupError(
            f"experiment version {row[0]} ({model}) was built from other snapshots than the "
            f"live version {live_id}, so it wouldn't compare models only. Build it again "
            f"from the live version's snapshots (no fetch in between): {build}"
        )
    return int(row[0])


def _mean(values) -> float | None:
    values = list(values)
    return sum(values) / len(values) if values else None


def score_experiment(
    exp: Experiment, runs: list[VariantRun], dev_ids: set[str]
) -> ExperimentResult:
    """nDCG@10 per variant over the dev queries (test labels are never read), each paired
    with the control over the queries both can be scored on."""
    scores = []
    for vr in runs:
        dev_qrels = {q: g for q, g in vr.qrels.items() if q in dev_ids}
        scores.append(
            per_query({q: r for q, r in vr.run.results.items() if q in dev_ids}, dev_qrels)
        )
    control = scores[0]["ndcg@10"]
    results = []
    for i, (vr, metric) in enumerate(zip(runs, scores, strict=True)):
        ndcg = metric["ndcg@10"]
        delta = None
        if i > 0:
            common = sorted(set(ndcg) & set(control))
            delta = paired_bootstrap([ndcg[q] for q in common], [control[q] for q in common])
        latency = list(vr.run.latency_ms.values())
        results.append(
            VariantResult(
                variant=vr.variant,
                version=vr.version,
                run=vr.run,
                ndcg=bootstrap([v for _, v in sorted(ndcg.items())]),
                delta=delta,
                judged=_mean(metric["judged@10"].values()),
                p95_ms=float(np.percentile(latency, 95)) if latency else None,
            )
        )
    ranked = sorted(
        results,
        key=lambda r: -r.ndcg.mean if not math.isnan(r.ndcg.mean) else math.inf,
    )
    finalists = [r.variant.name for r in ranked[:FINALISTS]]
    by_name = {r.variant.name: r for r in results}
    needs = [n for n in finalists if (by_name[n].judged or 0.0) < JUDGED_MIN]
    return ExperimentResult(exp, results, len(control), finalists, needs)


def run_experiment(
    conn,
    base_url: str,
    exp: Experiment,
    queries: list[Query],
    labels: dict[str, dict[str, int]],
    runs_dir: Path | None = None,
) -> ExperimentResult:
    """Run every variant on the dev queries (never the test split), each on its model's
    index version, and score it with that version's alias map."""
    dev = [q for q in queries if q.split == "dev"]
    if not dev:
        raise QuerySetError("no dev queries to run the experiment on")
    runs = []
    for variant in exp.variants:
        version = version_for(conn, variant.model)
        run = run_api(
            base_url,
            variant.mode,
            dev,
            RUN_K,
            index_version=version,
            weights=variant.weights,
            model=variant.model,
        )
        run.system = variant.name
        run.config["experiment"] = exp.id
        if runs_dir is not None:
            save_run(run, runs_dir / exp.id)
        qrels, _ = canonical(labels, alias_map(conn, version))
        runs.append(VariantRun(variant, version, run, qrels))
    return score_experiment(exp, runs, {q.id for q in dev})


def finalist_pairs(result: ExperimentResult, depth: int = POOL_DEPTH) -> set[tuple[str, str]]:
    """(query id, place key) of the top depth places of each finalist that needs labels."""
    pairs = set()
    for r in result.variants:
        if r.variant.name in result.needs_labels:
            for query_id, keys in r.run.results.items():
                pairs.update((query_id, k) for k in list(dict.fromkeys(keys))[:depth])
    return pairs


def _fmt(value: float | None, digits: int = 3) -> str:
    return "—" if value is None or math.isnan(value) else f"{value:.{digits}f}"


def _variant_text(r: VariantResult) -> str:
    text = f"{r.variant.name} {_fmt(r.ndcg.mean)} [{_fmt(r.ndcg.ci_low)}, {_fmt(r.ndcg.ci_high)}]"
    if r.delta is not None:
        text += (
            f" (Δ {r.delta.delta:+.3f} [{r.delta.ci_low:+.3f}, {r.delta.ci_high:+.3f}], "
            f"p {_fmt(r.delta.p, 2)})"
            if not math.isnan(r.delta.delta)
            else " (Δ —)"
        )
    return text


def log_line(result: ExperimentResult) -> str:
    """One line for docs/EVAL.md's experiment log."""
    exp = result.experiment
    control = result.variants[0].run
    parts = "; ".join(_variant_text(r) for r in result.variants)
    needs = ", ".join(result.needs_labels) or "none"
    return (
        f"- **{exp.id}** (Task {exp.task}, {control.created_at[:10]}, git {control.git_sha}, "
        f"{result.queries} dev queries): {exp.question} nDCG@10 with 95% CI, control first: "
        f"{parts}. Finalists: {', '.join(result.finalists)}; judged@10 under {JUDGED_MIN}: "
        f"{needs}."
    )


def update_log(eval_md: Path, line: str, exp_id: str) -> None:
    """Put line in the experiment log between the markers, replacing exp_id's old line."""
    text = eval_md.read_text(encoding="utf-8")
    if LOG_START not in text or LOG_END not in text:
        raise ValueError(f"{eval_md} has no {LOG_START} … {LOG_END} block for the log")
    head, rest = text.split(LOG_START, 1)
    block, tail = rest.split(LOG_END, 1)
    lines = [ln for ln in block.strip("\n").splitlines() if ln.strip() and ln.strip() != LOG_EMPTY]
    prefix = f"- **{exp_id}**"
    for i, existing in enumerate(lines):
        if existing.startswith(prefix):
            lines[i] = line
            break
    else:
        lines.append(line)
    eval_md.write_text(f"{head}{LOG_START}\n" + "\n".join(lines) + f"\n{LOG_END}{tail}", "utf-8")


def format_table(result: ExperimentResult) -> str:
    """The terminal summary: one row per variant."""
    rows = [
        f"{'variant':<14} {'mode':<8} {'model':<10} {'version':>7} {'nDCG@10 [95% CI]':<24} "
        f"{'Δ vs control [95% CI], p':<30} {'judged@10':>9} {'p95 ms':>7}"
    ]
    for r in result.variants:
        ci = f"{_fmt(r.ndcg.mean)} [{_fmt(r.ndcg.ci_low)}, {_fmt(r.ndcg.ci_high)}]"
        if r.delta is None:
            delta = "control"
        elif math.isnan(r.delta.delta):
            delta = "—"
        else:
            delta = (
                f"{r.delta.delta:+.3f} [{r.delta.ci_low:+.3f}, {r.delta.ci_high:+.3f}], "
                f"{_fmt(r.delta.p, 2)}"
            )
        rows.append(
            f"{r.variant.name:<14} {r.variant.mode:<8} {r.variant.model:<10} {r.version:>7} "
            f"{ci:<24} {delta:<30} {_fmt(r.judged, 2):>9} {_fmt(r.p95_ms, 0):>7}"
        )
    return "\n".join(rows)
