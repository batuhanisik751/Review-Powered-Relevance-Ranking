import math

import pytest

from engine.eval.metrics import (
    METRICS,
    average_precision,
    bootstrap,
    evaluate,
    judged_at_k,
    mrr_at_k,
    ndcg_at_k,
    paired_bootstrap,
    precision_at_k,
    recall_at_k,
)

RUN = ["x", "r1", "y", "r2"]
QRELS = {"r1": 2, "r2": 3, "r3": 2, "x": 0}


def test_ndcg_hand_computed():
    ranked = ["a", "b", "c"]
    qrels = {"a": 0, "b": 2, "c": 1, "d": 3}
    assert ndcg_at_k(ranked, qrels, 3) == pytest.approx(0.254747, abs=1e-6)


def test_ap_divides_by_all_relevant():
    # The 2025 formula divided by the relevant places retrieved (2) and gave 0.5.
    assert average_precision(RUN, QRELS) == pytest.approx(0.333333, abs=1e-6)


def test_mrr_p_recall():
    assert mrr_at_k(RUN, QRELS, 10) == pytest.approx(0.5)
    assert precision_at_k(RUN, QRELS, 2) == pytest.approx(0.5)
    assert recall_at_k(RUN, QRELS, 4) == pytest.approx(0.666667, abs=1e-6)


def test_empty_qrels_is_skipped_not_zero():
    summary = evaluate({"q1": ["a"], "q2": ["b"]}, {"q1": {"a": 3}})
    assert set(summary) == set(METRICS)
    assert all(s.n == 1 for s in summary.values())
    assert summary["ndcg@10"].mean == pytest.approx(1.0)

    # Labels that are all 0: nDCG is undefined (left out), P@5 is 0 (counted).
    summary = evaluate({"q1": ["a"], "q3": ["c"]}, {"q1": {"a": 3}, "q3": {"c": 0}})
    assert summary["ndcg@10"].n == 1
    assert summary["p@5"].n == 2
    assert summary["p@5"].mean == pytest.approx(0.1)


def test_no_scored_queries_gives_n_zero():
    summary = evaluate({"q1": ["a"]}, {})
    assert all(s.n == 0 and math.isnan(s.mean) for s in summary.values())


def test_short_and_empty_rankings():
    assert precision_at_k(["a", "z"], {"a": 2}, 5) == pytest.approx(0.2)
    assert judged_at_k(["a", "z"], {"a": 2}, 10) == pytest.approx(0.5)
    assert judged_at_k([], {"a": 2}, 10) is None
    assert ndcg_at_k([], {"a": 2}, 10) == 0.0
    # A labeled query the run is missing counts as an empty ranking.
    summary = evaluate({"q1": ["a"]}, {"q1": {"a": 3}, "q2": {"b": 2}})
    assert summary["ndcg@10"].n == 2
    assert summary["ndcg@10"].mean == pytest.approx(0.5)


def test_duplicate_keys_count_once():
    qrels = {"b": 2, "c": 1, "d": 3}
    assert ndcg_at_k(["b", "b", "c"], qrels, 3) == pytest.approx(ndcg_at_k(["b", "c"], qrels, 3))
    assert precision_at_k(["b", "b"], qrels, 2) == pytest.approx(0.5)


def test_undefined_metrics_return_none():
    assert ndcg_at_k(["a"], {"a": 0}, 10) is None
    assert average_precision(["a"], {"a": 1}) is None
    assert mrr_at_k(["a"], {"a": 1}, 10) is None
    assert recall_at_k(["a"], {"a": 1}, 10) is None
    assert precision_at_k(["a"], {"a": 1}, 5) == 0.0


def test_bootstrap_ci_contains_mean_and_is_deterministic():
    values = [0.1, 0.9, 0.4, 0.7, 0.3, 0.8, 0.2]
    first, second = bootstrap(values), bootstrap(values)
    assert first == second
    assert first.ci_low <= first.mean <= first.ci_high
    assert first.n == 7
    assert first.mean == pytest.approx(sum(values) / 7)
    constant = bootstrap([0.5] * 10)
    assert constant.ci_low == constant.ci_high == constant.mean == pytest.approx(0.5)


def test_paired_bootstrap():
    same = paired_bootstrap([0.2, 0.5, 0.9], [0.2, 0.5, 0.9])
    assert same.delta == 0.0
    assert same.p == 1.0
    better = paired_bootstrap([1.0] * 20, [0.0] * 20)
    assert better.delta == pytest.approx(1.0)
    assert better.ci_low > 0
    assert better.p < 0.01
    assert better.n == 20


def test_paired_bootstrap_needs_equal_lengths():
    with pytest.raises(ValueError):
        paired_bootstrap([1.0, 0.0], [1.0])
