from pathlib import Path

import pytest
import yaml

from engine.cli import main
from engine.config import load_json_config
from engine.eval.queries import (
    INTENTS,
    MAX_TEXT,
    QuerySetError,
    freeze,
    intent_counts,
    load_frozen,
    load_queries,
)

FIXTURE = Path(__file__).parents[1] / "fixtures" / "eval" / "queries.yaml"
SIZES = {"dev": 8, "test": 4}


def write(tmp_path: Path, rows: list[dict]) -> Path:
    path = tmp_path / "queries.yaml"
    path.write_text(yaml.safe_dump(rows, sort_keys=False))
    return path


def full_set(dev: int = 40, test: int = 20) -> list[dict]:
    rows = []
    for i in range(dev + test):
        rows.append(
            {
                "id": f"q{i:02d}",
                "text": f"query number {i}",
                "city": "boston",
                "intents": [INTENTS[i % len(INTENTS)]],
                "split": "dev" if i < dev else "test",
            }
        )
    return rows


def test_fixture_queries_load():
    queries = load_queries(FIXTURE, SIZES)
    assert len(queries) == 12
    assert queries[0].id == "f01"
    assert queries[0].intents == ("cuisine",)
    assert queries[0].user_location is None
    near = next(q for q in queries if q.id == "f06")
    assert near.user_location == (42.3505, -71.076)
    counts = intent_counts(queries)
    assert counts["cuisine"] == {"dev": 3, "test": 1}
    assert set(counts) == set(INTENTS)


def test_every_problem_is_reported(tmp_path):
    rows = full_set(8, 4)
    rows[1]["id"] = rows[0]["id"]  # duplicate id
    rows[2]["intents"] = ["cusine"]  # unknown intent
    rows[3]["split"] = "train"  # bad split
    rows[4]["text"] = "tacos near me"  # near me without a location
    with pytest.raises(QuerySetError) as err:
        load_queries(write(tmp_path, rows), SIZES)
    message = str(err.value)
    assert "duplicate id 'q00'" in message
    assert "unknown intent 'cusine'" in message
    assert "split must be dev or test" in message
    assert "user_location" in message


def test_every_near_me_phrase_needs_a_location(tmp_path):
    # The same phrases the API reads as "near me" (config/query_words.json), however written.
    phrases = load_json_config("query_words")["near_me"]
    expected = {"near me", "nearby", "around me", "close to me", "close by", "near here"}
    assert expected <= set(phrases)
    for phrase in [*phrases, "near-me", "Near  ME", "near\tme"]:
        rows = full_set(8, 4)
        rows[0]["text"] = f"pizza {phrase}"
        with pytest.raises(QuerySetError, match="needs a user_location"):
            load_queries(write(tmp_path, rows), SIZES)
    rows = full_set(8, 4)
    rows[0]["text"] = "pizza nearby"
    rows[0]["user_location"] = {"lat": 42.35, "lon": -71.07}
    assert load_queries(write(tmp_path, rows), SIZES)[0].user_location == (42.35, -71.07)


def test_field_checks(tmp_path):
    rows = full_set(8, 4)
    rows[0]["city"] = "springfield"
    rows[1]["text"] = "x" * 301
    rows[2]["text"] = rows[3]["text"].upper()  # same text ignoring case
    rows[5]["user_location"] = {"lat": 95, "lon": 0}
    rows[6]["intent"] = ["cuisine"]  # typo of a field name
    rows[7]["id"] = "Bad ID"
    with pytest.raises(QuerySetError) as err:
        load_queries(write(tmp_path, rows), SIZES)
    message = str(err.value)
    for expected in [
        "unknown city 'springfield'",
        "longer than 200",
        "same text as",
        "lat must be from -90 to 90",
        "unknown field 'intent'",
        "id must match",
    ]:
        assert expected in message


def test_split_sizes_enforced(tmp_path):
    with pytest.raises(QuerySetError, match="dev has 9 queries; it needs 8"):
        load_queries(write(tmp_path, full_set(9, 4)), SIZES)


def test_empty_file_is_reported_not_crashed(tmp_path):
    path = tmp_path / "queries.yaml"
    path.write_text("# only comments\n")
    with pytest.raises(QuerySetError, match="dev has 0 queries; it needs 8"):
        load_queries(path, SIZES)


def test_edited_queries_refused(tmp_path):
    path = write(tmp_path, full_set(8, 4))
    lock = tmp_path / "queries.lock"
    digest = freeze(path, lock, SIZES)
    assert lock.read_text().strip() == digest
    assert len(load_frozen(path, lock, SIZES)) == 12
    path.write_text(path.read_text().replace("query number 3", "query number 3!"))
    with pytest.raises(QuerySetError, match="engine eval queries freeze"):
        load_frozen(path, lock, SIZES)


def test_unfrozen_set_refused(tmp_path):
    path = write(tmp_path, full_set(8, 4))
    with pytest.raises(QuerySetError, match="not frozen"):
        load_frozen(path, tmp_path / "queries.lock", SIZES)


def test_freeze_refuses_an_invalid_set(tmp_path):
    lock = tmp_path / "queries.lock"
    with pytest.raises(QuerySetError):
        freeze(write(tmp_path, full_set(7, 4)), lock, SIZES)
    assert not lock.exists()


def test_cli_check_prints_counts(tmp_path, capsys):
    path = write(tmp_path, full_set())
    assert main(["eval", "queries", "check", "--queries", str(path)]) == 0
    out = capsys.readouterr().out
    assert "cuisine" in out and "40 dev, 20 test" in out


def test_cli_check_reports_problems(tmp_path, capsys):
    path = write(tmp_path, full_set(39, 20))
    assert main(["eval", "queries", "check", "--queries", str(path)]) == 1
    assert "dev has 39 queries; it needs 40" in capsys.readouterr().err


def test_cli_freeze_writes_lock(tmp_path, capsys):
    path = write(tmp_path, full_set())
    lock = tmp_path / "queries.lock"
    assert main(["eval", "queries", "freeze", "--queries", str(path), "--lock", str(lock)]) == 0
    assert lock.exists()
    assert "frozen" in capsys.readouterr().out


def test_query_check_edge_cases_are_reported_not_crashed(tmp_path):
    rows = full_set()
    rows[0]["city"] = ["boston"]
    rows[1]["text"] = "tacos near me"
    rows[1]["user_location"] = None
    rows[2]["id"] = "d02\n"
    rows[3]["split"] = ["dev"]
    with pytest.raises(QuerySetError) as err:
        load_queries(write(tmp_path, rows))
    message = str(err.value)
    assert "unknown city ['boston']" in message
    assert "needs a user_location" in message
    assert "id must match" in message
    assert "split must be dev or test" in message


def test_text_limit_is_the_apis():
    # Review finding: the API's limit fell to 200 in Phase 6 while this stayed 300, so a
    # 201-character query passed here and then stopped an eval run with a 422.
    import re

    schemas = Path(__file__).parents[2] / "web" / "lib" / "api" / "schemas.ts"
    api = re.search(r"export const MAX_Q_CHARS = (\d+);", schemas.read_text())
    assert api and MAX_TEXT == int(api.group(1))
