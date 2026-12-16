import json
import math
import re
from pathlib import Path

import pytest

from engine.eval.qrels import load_qrels
from engine.eval.queries import load_queries
from engine.eval.report import _number, build_report, latency_summary, metrics_summary
from engine.eval.systems import load_run

FIX = Path(__file__).parents[1] / "fixtures" / "eval"
NAMES = {k: f"Place {k.upper()}" for k in "abcdeghxywq"}


@pytest.fixture
def report() -> str:
    queries = [q for q in load_queries(FIX / "queries.yaml", {}) if q.split == "dev"]
    runs = [load_run(FIX / "run_hybrid.json"), load_run(FIX / "run_legacy.json")]
    return build_report(runs, load_qrels(FIX / "qrels.tsv"), queries, NAMES, orphans=0)


def row(report: str, first_cell: str) -> list[str]:
    for line in report.splitlines():
        cells = [c.strip() for c in line.strip("|").split("|")]
        if cells and cells[0] == first_cell:
            return cells
    raise AssertionError(f"no row {first_cell!r}")


def test_report_tables_from_fixtures(report):
    # Hand-computed nDCG@10: hybrid (1 + 0.796708 + 1) / 3, legacy (0.393578 + 0.413118 + 0) / 3.
    hybrid, legacy = row(report, "hybrid"), row(report, "legacy_minilm_location")
    assert hybrid[1].startswith("0.932 (")
    assert legacy[1].startswith("0.269 (")
    assert "low" not in hybrid[5] and legacy[5].startswith("0.500") and "low" in legacy[5]
    assert hybrid[6:8] == ["20", "29"] and legacy[6:8] == ["—", "—"]
    assert "engine eval pool --add-run" in report
    assert re.search(r"nDCG@10 delta \+0\.663 \(95% CI", report)
    # Per-intent n comes from the labels: f01 cuisine; f02 attribute+dish; f03 vibe+attribute.
    assert row(report, "attribute")[1] == "2"
    assert row(report, "cuisine")[1] == "1"
    assert row(report, "location")[1:] == ["0", "—", "—"]


def test_worst_queries_in_order(report):
    worst = report[report.index("## Worst") :]
    assert worst.index('"vegan brunch"') < worst.index('"tacos"') < worst.index('"quiet cafe')
    assert "Place E (1), Place D (2)" in worst


def test_only_the_splits_labels_are_scored(report):
    # f09 is a test-split label; it must not be scored as an empty dev ranking.
    assert "Queries scored: 3 of 8" in report
    assert "f09" not in report


def test_unlabeled_top_results_say_so():
    queries = [q for q in load_queries(FIX / "queries.yaml", {}) if q.split == "dev"]
    run = load_run(FIX / "run_legacy.json")
    text = build_report([run], load_qrels(FIX / "qrels.tsv"), queries, NAMES, orphans=2)
    assert "Place Y (unlabeled)" in text
    assert "Orphan labels: 2" in text


def test_latency_summary():
    assert latency_summary({"a": 10, "b": 20, "c": 30, "d": 40}) == pytest.approx((25, 38.5))
    assert latency_summary({}) is None


def test_again_reason_recorded():
    queries = [q for q in load_queries(FIX / "queries.yaml", {}) if q.split == "test"]
    runs = [load_run(FIX / "run_hybrid.json")]
    first = build_report(runs, load_qrels(FIX / "qrels.tsv"), queries, NAMES, 0, test_run=(1, None))
    assert "- Test split run 1 (the test split is run once)" in first
    again = build_report(
        runs, load_qrels(FIX / "qrels.tsv"), queries, NAMES, 0, test_run=(2, "a label typo fixed")
    )
    assert "- Test split run 2; reason: a label typo fixed" in again
    dev = build_report(runs, load_qrels(FIX / "qrels.tsv"), queries, NAMES, 0)
    assert "Test split run" not in dev


def test_metrics_summary_matches_the_report(report):
    queries = [q for q in load_queries(FIX / "queries.yaml", {}) if q.split == "dev"]
    runs = [load_run(FIX / "run_hybrid.json"), load_run(FIX / "run_legacy.json")]
    summary = metrics_summary(runs, load_qrels(FIX / "qrels.tsv"), queries)
    assert summary["split"] == "dev"
    assert summary["baseline"] == "legacy_minilm_location"
    assert summary["indexVersion"] == 3 and summary["gitSha"] == "abc1234"
    assert summary["createdAt"] == runs[0].created_at
    assert summary["queries"] > 0
    systems = {s["system"]: s["metrics"] for s in summary["systems"]}
    assert list(systems) == ["hybrid", "legacy_minilm_location"]
    for name, metrics in systems.items():
        assert list(metrics) == ["ndcg@10", "mrr@10", "p@5", "recall@50", "judged@10"]
        ndcg = metrics["ndcg@10"]
        cell = row(report, name)[1]  # the report's nDCG@10 cell for the same run
        assert cell.startswith(f"{ndcg['mean']:.3f} ({ndcg['ciLow']:.3f}")
    json.dumps(summary, allow_nan=False)  # a metric with no value is null, never NaN


def _dev_summary(**kwargs) -> dict:
    queries = [q for q in load_queries(FIX / "queries.yaml", {}) if q.split == "dev"]
    runs = [load_run(FIX / "run_hybrid.json"), load_run(FIX / "run_legacy.json")]
    return metrics_summary(runs, load_qrels(FIX / "qrels.tsv"), queries, **kwargs)


def test_summary_has_by_intent_means():
    # f01 cuisine; f02 attribute+dish; f03 vibe+attribute (the fixture's per-query nDCG@10:
    # hybrid 1, 0.796708, 1; legacy 0.393578, 0.413118, 0).
    by_intent = _dev_summary()["byIntent"]
    assert [b["intent"] for b in by_intent] == [
        "cuisine",
        "attribute",
        "vibe",
        "dish",
        "location",
        "combined",
    ]
    rows = {b["intent"]: b for b in by_intent}
    assert rows["cuisine"]["queries"] == 1
    assert rows["cuisine"]["systems"]["hybrid"] == pytest.approx(1.0)
    assert rows["cuisine"]["systems"]["legacy_minilm_location"] == pytest.approx(0.393578, abs=1e-6)
    assert rows["attribute"]["queries"] == 2
    assert rows["attribute"]["systems"]["hybrid"] == pytest.approx((0.796708 + 1) / 2, abs=1e-6)
    legacy_attribute = rows["attribute"]["systems"]["legacy_minilm_location"]
    assert legacy_attribute == pytest.approx(0.413118 / 2, abs=1e-6)
    assert rows["vibe"]["systems"]["legacy_minilm_location"] == 0.0
    assert list(rows["dish"]["systems"]) == ["hybrid", "legacy_minilm_location"]


def test_summary_by_intent_null_when_no_labeled_query():
    summary = _dev_summary()
    rows = {b["intent"]: b for b in summary["byIntent"]}
    assert rows["location"] == {
        "intent": "location",
        "queries": 0,
        "systems": {"hybrid": None, "legacy_minilm_location": None},
    }
    json.dumps(summary, allow_nan=False)


def test_summary_lists_worst_queries_with_text(report):
    worst = _dev_summary()["worst"]
    # Same order as the report: lowest hybrid nDCG@10 first, ties by query id.
    assert [w["queryId"] for w in worst] == ["f02", "f01", "f03"]
    assert worst[0] == {
        "queryId": "f02",
        "text": "vegan brunch",
        "ndcg10": pytest.approx(0.796708, abs=1e-6),
    }
    section = report[report.index("## Worst") :]
    assert section.index('"vegan brunch"') < section.index('"tacos"') < section.index('"quiet cafe')
    assert len(worst) <= 5


def test_site_numbers_round_like_the_report():
    # A mean just below a tie (the report's 0.747) was rounded to 6 places first, which made it
    # 0.7475, and the site then showed 0.748. The site's number must round as the report's does.
    below_tie = math.nextafter(0.7475, 0)
    assert f"{below_tie:.3f}" == "0.747"
    assert f"{_number(below_tie):.3f}" == "0.747"
    assert _number(float("nan")) is None
