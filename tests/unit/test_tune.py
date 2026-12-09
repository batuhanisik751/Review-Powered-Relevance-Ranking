import json

import pytest

from engine.eval.experiments import EXPERIMENTS_DIR, ExperimentFileError
from engine.eval.tune import (
    Step,
    coordinate_search,
    get_param,
    load_tune,
    set_param,
    tune_log_line,
)

START = {"dist": 0.25, "attr": 0.15, "decayShape": "exp", "area": {"dist": 0.5, "marginKm": 1.0}}


def test_coordinate_search_finds_the_better_value():
    def score(w):
        return 1.0 - abs(w["dist"] - 0.5) - (0.2 if w["decayShape"] == "linear" else 0.0)

    result = coordinate_search(
        score,
        START,
        {"dist": [0.0, 0.25, 0.5, 1.0], "decayShape": ["exp", "linear"]},
        min_gain=0.01,
        rounds=2,
    )
    assert result.best["dist"] == 0.5 and result.best["decayShape"] == "exp"
    assert result.start_score == pytest.approx(0.75) and result.best_score == pytest.approx(1.0)
    kept = [s for s in result.steps if s.kept]
    assert kept == [Step("dist", 0.5, pytest.approx(1.0), True)]
    assert START["dist"] == 0.25  # the start is never changed in place


def test_small_gains_are_not_kept():
    def score(w):
        return 0.5 + (0.005 if w["attr"] == 0.3 else 0.0)

    result = coordinate_search(score, START, {"attr": [0.15, 0.3]}, min_gain=0.01, rounds=2)
    assert result.best == START and result.best_score == 0.5
    assert [(s.value, s.kept) for s in result.steps] == [(0.3, False)]
    bigger = coordinate_search(score, START, {"attr": [0.3]}, min_gain=0.001, rounds=2)
    assert bigger.best["attr"] == 0.3


def test_rounds_bounded():
    calls = []

    def score(w):
        calls.append(w)
        # b only pays once a is 1, so a second round finds what the first couldn't.
        return w["a"] + (2 * w["b"] if w["a"] >= 1 else 0)

    params = {"b": [0, 1], "a": [0, 1]}
    one = coordinate_search(score, {"a": 0, "b": 0}, params, min_gain=0.01, rounds=1)
    assert one.best == {"a": 1, "b": 0} and len(calls) == 3  # start, b=1, a=1
    calls.clear()
    two = coordinate_search(score, {"a": 0, "b": 0}, params, min_gain=0.01, rounds=2)
    assert two.best == {"a": 1, "b": 1} and two.best_score == 3
    calls.clear()
    many = coordinate_search(score, {"a": 0, "b": 0}, params, min_gain=0.01, rounds=10)
    assert many.best == two.best
    assert len(calls) <= 1 + 3 * 2  # stops after the first round that keeps nothing
    with pytest.raises(ValueError, match="rounds"):
        coordinate_search(score, {"a": 0, "b": 0}, params, min_gain=0.01, rounds=0)


def test_nested_area_keys():
    changed = set_param(START, "area.dist", 2.0)
    assert changed["area"] == {"dist": 2.0, "marginKm": 1.0}
    assert START["area"]["dist"] == 0.5
    assert get_param(changed, "area.dist") == 2.0 and get_param(changed, "dist") == 0.25
    result = coordinate_search(
        lambda w: w["area"]["dist"], START, {"area.dist": [0.5, 2.0]}, min_gain=0.01, rounds=1
    )
    assert result.best["area"]["dist"] == 2.0


def test_tune_file_checks(tmp_path):
    path = tmp_path / "tune.yaml"
    path.write_text(
        """
id: 5.4-weights
task: "5.4"
question: Which weights?
mode: fast
model: nope
start: config/missing.json
fixed: {bogus: 1}
min_gain: -1
rounds: 0
colour: red
params:
  dist: []
  nope: [1]
  area.wide: [1]
  decayShape: [exp, cubic]
"""
    )
    with pytest.raises(ExperimentFileError) as info:
        load_tune(path)
    message = str(info.value)
    for problem in [
        "mode",
        "nope",
        "missing.json",
        "bogus",
        "min_gain",
        "rounds",
        "colour",
        "params.dist",
        "params.nope",
        "area.wide",
        "cubic",
    ]:
        assert problem in message, problem


def test_the_5_4_file_loads():
    spec = load_tune(EXPERIMENTS_DIR / "5.4-weights.yaml")
    assert spec.id == "5.4-weights" and spec.mode == "hybrid"
    assert spec.min_gain == 0.01 and spec.rounds == 2
    assert set(spec.params) == {
        "dist",
        "attr",
        "decayPerKm",
        "freeRadiusKm",
        "decayShape",
        "area.dist",
    }
    config = json.loads((EXPERIMENTS_DIR.parents[1] / "config" / "weights.json").read_text())
    assert spec.start["dist"] == config["dist"] and spec.start["area"] == config["area"]
    assert not any(k.endswith("note") for k in spec.start)
    for name, values in spec.params.items():
        assert get_param(spec.start, name) in values, name  # the start is among the values


def test_tune_log_line():
    from engine.eval.metrics import Delta
    from engine.eval.tune import TuneResult, TuneSpec

    start = {"dist": 0.25, "decayShape": "exp", "area": {"dist": 0.5}}
    best = {"dist": 0.5, "decayShape": "exp", "area": {"dist": 1.0}}
    spec = TuneSpec(
        "5.4-weights", "5.4", "Which weights?", "hybrid", "minilm", start, {}, 0.01, 2, {}
    )
    result = TuneResult(best, 0.540, 0.512, [])
    line = tune_log_line(
        spec,
        result,
        Delta(0.028, 0.004, 0.051, 0.03, 40),
        date="2026-12-09",
        git_sha="abc1234",
        queries=40,
    )
    assert line.startswith("- **5.4-weights** (Task 5.4, 2026-12-09, git abc1234, 40 dev queries)")
    assert "0.512 at the start → 0.540" in line and "Δ +0.028 [+0.004, +0.051], p 0.03" in line
    assert "dist 0.25 → 0.5" in line and "area.dist 0.5 → 1.0" in line
    assert "decayShape" not in line  # unchanged settings aren't listed
    assert "not in config/weights.json" in line and "\n" not in line


def test_tune_command_lists_file_problems(tmp_path, capsys):
    from engine.cli import main

    bad = tmp_path / "tune.yaml"
    bad.write_text("id: x\ntask: '5.4'\nquestion: q?\nrounds: 0\nparams: {nope: [1]}\n")
    assert main(["eval", "tune", str(bad)]) == 1
    err = capsys.readouterr().err
    assert "rounds" in err and "params.nope" in err


def test_tune_command_needs_dev_labels(tmp_path, monkeypatch, capsys):
    import engine.eval.cli as cli
    from engine.cli import main
    from engine.eval.queries import freeze

    queries = tmp_path / "queries.yaml"
    queries.write_text(
        "".join(
            f"- {{id: q{i:02d}, text: made-up query {i}, city: boston, intents: [cuisine], "
            f"split: {'dev' if i < 40 else 'test'}}}\n"
            for i in range(60)
        )
    )
    lock = tmp_path / "queries.lock"
    freeze(queries, lock)
    monkeypatch.setattr(cli, "QUERIES_PATH", queries)
    monkeypatch.setattr(cli, "LOCK_PATH", lock)
    qrels = tmp_path / "qrels.tsv"
    qrels.write_text("query_id\tplace_key\tgrade\tlabeler\tlabeled_at\n")
    path = str(EXPERIMENTS_DIR / "5.4-weights.yaml")
    assert main(["eval", "tune", path, "--qrels", str(qrels)]) == 1
    assert "no labels for the dev queries" in capsys.readouterr().err


def test_tune_log_line_without_scores():
    from engine.eval.metrics import Delta
    from engine.eval.tune import TuneResult, TuneSpec

    start = {"dist": 0.25}
    spec = TuneSpec("5.4-weights", "5.4", "Which?", "hybrid", "minilm", start, {}, 0.01, 2, {})
    nan = float("nan")
    line = tune_log_line(
        spec,
        TuneResult(start, nan, nan, []),
        Delta(nan, nan, nan, nan, 0),
        date="2026-12-09",
        git_sha="abc1234",
        queries=0,
    )
    assert "nan" not in line and "nDCG@10 — at the start → —" in line


def _tune(tmp_path, extra: str, name: str = "tune.yaml"):
    path = tmp_path / name
    path.write_text('id: t\ntask: "5.4"\nquestion: Which?\n' + extra)
    return path


def test_tune_start_must_be_a_weights_file_in_the_repo(tmp_path):
    # Review finding: any JSON object counted as start weights, and an absolute path
    # outside the repo was read.
    params = "params: {dist: [0.1]}\n"
    with pytest.raises(ExperimentFileError) as info:
        load_tune(_tune(tmp_path, params + "start: config/models.json\n"))
    assert "start config/models.json: models is not in config/weights.json" in str(info.value)
    with pytest.raises(ExperimentFileError, match="start '/etc/hosts' is not a file in the repo"):
        load_tune(_tune(tmp_path, params + "start: /etc/hosts\n"))
    with pytest.raises(
        ExperimentFileError, match=r"start '\.\./x\.json' is not a file in the repo"
    ):
        load_tune(_tune(tmp_path, params + "start: ../x.json\n"))


def test_tune_values_must_be_usable(tmp_path):
    with pytest.raises(ExperimentFileError) as info:
        load_tune(_tune(tmp_path, "params: {dist: [0.1]}\nmin_gain: .nan\n"))
    assert "min_gain must be a number >= 0" in str(info.value)
    with pytest.raises(ExperimentFileError) as info:
        load_tune(_tune(tmp_path, "params: {dist: [-1, .inf], rrfK: [0.5]}\n", "t2.yaml"))
    message = str(info.value)
    assert "params.dist: -1 must be a number >= 0" in message
    assert "params.dist: inf must be a number >= 0" in message
    assert "params.rrfK: 0.5 must be a whole number >= 1" in message
    with pytest.raises(ExperimentFileError, match="does not exist"):
        load_tune(tmp_path / "nope.yaml")
