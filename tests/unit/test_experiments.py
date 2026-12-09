import json
import math

import pytest

from engine.eval.experiments import (
    LOG_END,
    LOG_START,
    Experiment,
    ExperimentFileError,
    Variant,
    VariantRun,
    finalist_pairs,
    load_experiment,
    log_line,
    run_experiment,
    score_experiment,
    update_log,
)
from engine.eval.queries import Query, QuerySetError
from engine.eval.systems import EvalRunError, Run, run_api
from tests.unit.test_systems import QUERIES, Stub

EXPERIMENTS = __import__("engine.eval.experiments", fromlist=["EXPERIMENTS_DIR"]).EXPERIMENTS_DIR


def write(tmp_path, text, name="exp.yaml"):
    path = tmp_path / name
    path.write_text(text)
    return path


def run_of(name, results, latency=None):
    return Run(
        system=name,
        split="dev",
        created_at="2026-12-09T10:00:00-05:00",
        index_version=1,
        git_sha="abc1234",
        config={},
        results=results,
        latency_ms=latency or {q: 10.0 for q in results},
    )


def test_experiment_file_checks(tmp_path):
    path = write(
        tmp_path,
        """
id: bad id!
task: 5.9
colour: blue
variants:
  - name: a
    mode: fast
    model: nope
    weights: {rel: 1, bogus: 2, area: {dist: 1, wide: 3}}
    extra: 1
  - {name: a, mode: hybrid, weights: {decayShape: 3, rrfK: "10"}}
""",
    )
    with pytest.raises(ExperimentFileError) as info:
        load_experiment(path)
    message = str(info.value)
    for problem in [
        "colour",
        "question",
        "id",
        "task",
        "fast",
        "nope",
        "bogus",
        "area.wide",
        "extra",
        "duplicate",
        "decayShape",
        "rrfK",
    ]:
        assert problem in message, problem
    one = write(
        tmp_path, "id: x\ntask: '5.1'\nquestion: q?\nvariants:\n  - {name: a, mode: dense}\n"
    )
    with pytest.raises(ExperimentFileError, match="at least 2 variants"):
        load_experiment(one)
    with pytest.raises(ExperimentFileError, match="mapping"):
        load_experiment(write(tmp_path, "- 1\n- 2\n"))


def test_load_experiment_defaults(tmp_path):
    path = write(
        tmp_path,
        """
id: 5.3-fusion
task: "5.3"
question: Which RRF k?
variants:
  - {name: k60, mode: hybrid}
  - {name: k10, mode: hybrid, model: arctic-s, weights: {rrfK: 10, area: {dist: 1}}}
""",
    )
    exp = load_experiment(path)
    assert exp.id == "5.3-fusion" and exp.task == "5.3" and exp.question == "Which RRF k?"
    control, k10 = exp.variants
    assert control == Variant("k60", "hybrid", "minilm", {})
    assert k10 == Variant("k10", "hybrid", "arctic-s", {"rrfK": 10, "area": {"dist": 1}})


def test_the_phase_5_experiment_files_load():
    paths = sorted(EXPERIMENTS.glob("5.[123]-*.yaml"))
    assert [p.stem for p in paths] == ["5.1-models", "5.2-chunks", "5.3-fusion"]
    for path in paths:
        exp = load_experiment(path)
        assert exp.id == path.stem
    models = load_experiment(EXPERIMENTS / "5.1-models.yaml")
    assert [(v.mode, v.model) for v in models.variants] == [
        ("dense", "minilm"),
        ("dense", "arctic-s"),
    ]
    fusion = load_experiment(EXPERIMENTS / "5.3-fusion.yaml")
    assert [v.mode for v in fusion.variants] == ["hybrid", "hybrid", "hybrid", "lexical", "dense"]
    assert [v.weights.get("rrfK") for v in fusion.variants[:3]] == [None, 30, 10]


def test_variant_must_run_on_its_model():
    stub = Stub(model="minilm")
    try:
        with pytest.raises(EvalRunError, match="arctic-s"):
            run_api(stub.url, "dense", QUERIES, model="arctic-s")
        run = run_api(stub.url, "dense", QUERIES, model="minilm")
        assert run.config["embed_model"] == "minilm"
    finally:
        stub.close()


def test_run_api_sends_the_weights(stub):
    weights = {"rrfK": 10, "area": {"dist": 1}}
    run = run_api(stub.url, "hybrid", QUERIES, weights=weights)
    # JSON text in a GET's query string; an object in a POST's body (a query with a location).
    assert json.loads(stub.requests[1]["weights"]) == weights
    assert stub.requests[-1]["weights"] == weights
    effective = run.config["weights"]
    assert effective["rrfK"] == 10 and effective["area"]["dist"] == 1
    assert effective["area"]["marginKm"] == 1.0 and effective["rel"] == 1.0
    plain = run_api(stub.url, "hybrid", QUERIES)
    assert "weights" not in stub.requests[-1]
    assert plain.config["weights"]["rrfK"] == 60


@pytest.fixture
def stub():
    s = Stub()
    yield s
    s.close()


def _experiment(names, mode="hybrid"):
    variants = tuple(
        Variant(n, mode, "minilm", {} if i == 0 else {"rrfK": 10 + i}) for i, n in enumerate(names)
    )
    return Experiment("5.3-test", "5.3", "Which k?", variants)


def test_experiment_scores_dev_only():
    exp = _experiment(["control", "other"])
    labels = {"d1": {"a": 3}, "d2": {"b": 2}, "t1": {"a": 3}}
    runs = [
        VariantRun(exp.variants[0], 1, run_of("control", {"d1": ["a"], "d2": ["x", "b"]}), labels),
        VariantRun(exp.variants[1], 1, run_of("other", {"d1": ["a"], "d2": ["b"]}), labels),
    ]
    result = score_experiment(exp, runs, {"d1", "d2"})
    control, other = result.variants
    assert control.ndcg.n == 2 and other.ndcg.n == 2  # t1 (test) is never scored
    assert result.queries == 2
    assert other.delta.n == 2 and other.delta.delta > 0
    assert control.delta is None
    tests_only = [Query("t1", "sushi", "boston", ("cuisine",), "test", None)]
    with pytest.raises(QuerySetError, match="no dev queries"):
        run_experiment(None, "http://127.0.0.1:9", exp, tests_only, labels)


def test_finalists_need_labels():
    exp = _experiment(["A", "B", "C", "D"])
    labels = {"d1": {"a": 3, "b": 2, "c": 1}}
    rankings = {
        "A": ["a", "b", "c"],  # nDCG 1.0, judged 1.0
        "B": ["a", "b", "x"],  # about 0.947, judged 2/3
        "C": ["b", "a", "c"],  # about 0.843, judged 1.0
        "D": ["x", "y", "c"],  # about 0.053
    }
    runs = [
        VariantRun(v, 1, run_of(v.name, {"d1": rankings[v.name]}), labels) for v in exp.variants
    ]
    result = score_experiment(exp, runs, {"d1"})
    assert result.finalists == ["A", "B", "C"]
    assert result.needs_labels == ["B"]
    by_name = {v.variant.name: v for v in result.variants}
    assert math.isclose(by_name["B"].judged, 2 / 3)
    assert by_name["A"].p95_ms == 10.0


def test_log_line_replaced_not_duplicated(tmp_path):
    exp = _experiment(["control", "other"])
    labels = {"d1": {"a": 3}}
    runs = [VariantRun(v, 1, run_of(v.name, {"d1": ["a"]}), labels) for v in exp.variants]
    result = score_experiment(exp, runs, {"d1"})
    line = log_line(result)
    assert line.startswith("- **5.3-test**") and "\n" not in line
    assert "control" in line and "other" in line and "1 dev queries" in line
    eval_md = tmp_path / "EVAL.md"
    eval_md.write_text(
        f"# Eval\n\n## Experiment log\n\n{LOG_START}\n_None yet._\n{LOG_END}\n\nAfter.\n"
    )
    update_log(eval_md, line, exp.id)
    update_log(eval_md, line.replace("Which k?", "Which k, again?"), exp.id)
    update_log(eval_md, "- **5.1-models** (Task 5.1): other", "5.1-models")
    text = eval_md.read_text()
    block = text[text.index(LOG_START) : text.index(LOG_END)]
    assert block.count("- **5.3-test**") == 1 and "Which k, again?" in block
    assert "5.1-models" in block and "_None yet._" not in block
    assert text.endswith("After.\n")
    eval_md.write_text("# no markers\n")
    with pytest.raises(ValueError, match="experiments:start"):
        update_log(eval_md, line, exp.id)


def test_pool_finalists():
    exp = _experiment(["A", "B", "C", "D"])
    labels = {"d1": {"a": 3, "b": 2, "c": 1}}
    rankings = {
        "A": ["a", "b", "c"],
        "B": ["a", "b"] + [f"new{i}" for i in range(15)],
        "C": ["b", "a", "c"],
        "D": ["x", "y", "c"],
    }
    runs = [
        VariantRun(v, 1, run_of(v.name, {"d1": rankings[v.name]}), labels) for v in exp.variants
    ]
    result = score_experiment(exp, runs, {"d1"})
    assert result.needs_labels == ["B"]
    pairs = finalist_pairs(result)
    assert pairs == {("d1", k) for k in rankings["B"][:10]}  # only B, its top 10


def test_experiment_command_lists_file_problems(tmp_path, capsys):
    from engine.cli import main

    bad = write(
        tmp_path, "id: x\ntask: '5.1'\nquestion: q?\nvariants:\n  - {name: a, mode: fast}\n"
    )
    assert main(["eval", "experiment", str(bad)]) == 1
    err = capsys.readouterr().err
    assert "mode 'fast'" in err and "at least 2 variants" in err


def test_experiment_command_needs_dev_labels(tmp_path, monkeypatch, capsys):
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
    qrels.write_text(
        "query_id\tplace_key\tgrade\tlabeler\tlabeled_at\nq45\tk\t3\towner\t2026-12-09T10:00:00-05:00\n"
    )
    path = str(EXPERIMENTS / "5.3-fusion.yaml")
    assert main(["eval", "experiment", path, "--qrels", str(qrels)]) == 1
    assert "no labels for the dev queries" in capsys.readouterr().err  # a test label doesn't count


def test_experiment_values_the_api_refuses(tmp_path):
    # Review finding: these passed the file check, then stopped a run with a 422.
    path = write(
        tmp_path,
        """
id: x
task: "5.1"
question: Which?
variants:
  - {name: a, mode: hybrid}
  - name: b
    mode: hybrid
    model: [minilm]
    weights: {dist: -0.5, attr: .nan, rel: .inf, rrfK: 0, 1: 2, area: {dist: -1}}
  - {name: c, mode: [hybrid], weights: {rrfK: 30.5}}
  - {name: d, mode: hybrid, weights: {rrfK: 30.0, dist: 0}}
""",
    )
    with pytest.raises(ExperimentFileError) as info:
        load_experiment(path)
    message = str(info.value)
    for problem in [
        "variant 'b': model ['minilm'] is not in config/models.json",
        "variant 'b': weights.dist must be a number >= 0",
        "variant 'b': weights.attr must be a number >= 0",
        "variant 'b': weights.rel must be a number >= 0",
        "variant 'b': weights.rrfK must be a whole number >= 1",
        "variant 'b': weights key 1 must be text",
        "variant 'b': weights.area.dist must be a number >= 0",
        "variant 'c': mode ['hybrid'] is not one of",
        "variant 'c': weights.rrfK must be a whole number >= 1",
    ]:
        assert problem in message, problem
    assert "variant 'd'" not in message


def test_a_missing_or_broken_experiment_file_is_a_clear_error(tmp_path):
    with pytest.raises(ExperimentFileError, match="does not exist"):
        load_experiment(tmp_path / "5.1-model.yaml")
    with pytest.raises(ExperimentFileError, match="is not valid YAML"):
        load_experiment(write(tmp_path, "id: [unclosed\n"))
