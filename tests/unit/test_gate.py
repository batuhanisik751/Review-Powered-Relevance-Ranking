from pathlib import Path

import pytest

from engine.cli import main
from engine.eval.gate import MAX_DROP, gate_decision, ndcg10
from engine.eval.qrels import load_qrels
from engine.eval.systems import load_run

FIX = Path(__file__).parents[1] / "fixtures" / "eval"
QRELS = load_qrels(FIX / "qrels.tsv")
DEV = {f"f0{i}" for i in range(1, 9)}  # qrels.tsv also labels f09, a test-split query


def score(name: str) -> float | None:
    return ndcg10(load_run(FIX / f"{name}.json"), QRELS, DEV)


def test_gate_passes_within_drop():
    # gate_ok swaps f03's two places: nDCG@10 falls from 1.0 to 1/log2(3) on that query,
    # (1 - 0.630930) / 3 = 0.123 overall, which is more than 0.02, so use a wide limit.
    live, new = score("gate_live"), score("gate_ok")
    assert live == pytest.approx(1.0)
    assert new == pytest.approx((1 + 1 + 0.630930) / 3, abs=1e-6)
    assert gate_decision(live, new, max_drop=0.2).passed
    assert gate_decision(live, live).passed
    assert gate_decision(live, live - MAX_DROP + 1e-9).passed


def test_gate_fails_beyond_drop():
    live, new = score("gate_live"), score("gate_worse")
    result = gate_decision(live, new)
    assert not result.passed
    assert result.drop == pytest.approx(live - new)
    assert "0.02" in result.reason
    assert not gate_decision(1.0, 1.0 - MAX_DROP - 1e-6).passed


def test_gate_passes_without_live_version():
    assert gate_decision(None, 0.5).passed
    assert "no live" in gate_decision(None, 0.5).reason
    assert gate_decision(None, None).passed


def test_gate_fails_when_new_version_cannot_be_scored():
    # Labels exist (the CLI skips earlier when there are none) but none matches the new
    # version, say after a source regenerated its IDs: the new version is unmeasured.
    result = gate_decision(0.5, None)
    assert not result.passed
    assert "can't be scored" in result.reason
    assert ndcg10(load_run(FIX / "gate_live.json"), {}, DEV) is None


def test_gate_ignores_labels_of_other_queries():
    # f09 has a label but no run results; counted, it would drag 1.0 down to 0.75.
    assert ndcg10(load_run(FIX / "gate_live.json"), QRELS, DEV | {"f09"}) == pytest.approx(0.75)
    assert score("gate_live") == pytest.approx(1.0)


def test_better_new_version_passes():
    assert gate_decision(0.4, 0.9).passed


def test_gate_cli_skips_without_frozen_queries(tmp_path, capsys):
    lock = tmp_path / "missing.lock"
    empty = tmp_path / "qrels.tsv"
    assert main(["eval", "gate", "--lock", str(lock), "--qrels", str(empty)]) == 0
    assert "gate skipped" in capsys.readouterr().out


def test_gate_cli_fails_when_labels_exist_but_queries_are_not_frozen(tmp_path, capsys):
    lock = tmp_path / "missing.lock"
    assert main(["eval", "gate", "--lock", str(lock), "--qrels", str(FIX / "qrels.tsv")]) == 1
    assert "engine eval queries freeze" in capsys.readouterr().err
