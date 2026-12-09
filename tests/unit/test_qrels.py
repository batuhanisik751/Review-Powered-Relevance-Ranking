from datetime import datetime, timedelta, timezone

import pytest

from engine.eval.qrels import QRELS_HEADER, append_label, canonical, load_qrels

WHEN = datetime(2026, 12, 8, 21, 0, tzinfo=timezone(timedelta(hours=-5)))


def test_missing_file_is_empty(tmp_path):
    assert load_qrels(tmp_path / "qrels.tsv") == {}


def test_append_writes_header_once(tmp_path):
    path = tmp_path / "qrels" / "qrels.tsv"
    append_label(path, "q1", "osm:node/1", 2, now=WHEN)
    append_label(path, "q1", "osm:node/2", 0, now=WHEN)
    lines = path.read_text().splitlines()
    assert lines[0] == "\t".join(QRELS_HEADER)
    assert lines[1] == "q1\tosm:node/1\t2\towner\t2026-12-08T21:00:00-05:00"
    assert len(lines) == 3


def test_last_row_wins(tmp_path):
    path = tmp_path / "qrels.tsv"
    append_label(path, "q1", "a", 1, now=WHEN)
    append_label(path, "q1", "a", 3, now=WHEN)
    append_label(path, "q2", "a", 0, now=WHEN)
    assert load_qrels(path) == {"q1": {"a": 3}, "q2": {"a": 0}}


def test_append_rejects_bad_grade(tmp_path):
    with pytest.raises(ValueError):
        append_label(tmp_path / "qrels.tsv", "q1", "a", 4)


def test_torn_last_line_is_skipped(tmp_path, capsys):
    path = tmp_path / "qrels.tsv"
    append_label(path, "q1", "osm:node/7", 2, now=WHEN)
    with path.open("a") as f:
        f.write("q1\tosm:node/1\t")  # the labeler was killed mid-write
    assert load_qrels(path) == {"q1": {"osm:node/7": 2}}
    assert "skipped line 3" in capsys.readouterr().err


def test_append_after_torn_line_starts_a_new_line(tmp_path):
    path = tmp_path / "qrels.tsv"
    append_label(path, "q1", "a", 2, now=WHEN)
    with path.open("a") as f:
        f.write("q1\tb\t")
    append_label(path, "q1", "c", 3, now=WHEN)
    assert load_qrels(path) == {"q1": {"a": 2, "c": 3}}


def test_labels_follow_member_keys():
    qrels = {"q1": {"osm:node/7": 2, "overture:y": 1}}
    aliases = {"osm:node/7": "overture:x", "overture:x": "overture:x", "overture:y": "overture:y"}
    mapped, orphans = canonical(qrels, aliases)
    assert mapped == {"q1": {"overture:x": 2, "overture:y": 1}}
    assert orphans == []


def test_colliding_labels_keep_the_highest_grade():
    qrels = {"q1": {"osm:node/7": 1, "overture:x": 3}}
    aliases = {"osm:node/7": "overture:x", "overture:x": "overture:x"}
    assert canonical(qrels, aliases)[0] == {"q1": {"overture:x": 3}}


def test_orphan_labels_reported():
    qrels = {"q1": {"osm:node/7": 2, "osm:way/9": 0}, "q2": {"osm:way/9": 1}}
    aliases = {"osm:node/7": "osm:node/7"}
    mapped, orphans = canonical(qrels, aliases)
    assert mapped == {"q1": {"osm:node/7": 2}}
    assert orphans == [("q1", "osm:way/9"), ("q2", "osm:way/9")]


def test_a_bom_before_the_header_is_fine(tmp_path, capsys):
    path = tmp_path / "qrels.tsv"
    rows = "\t".join(QRELS_HEADER) + "\nq1\tosm:node/1\t2\towner\t2026-12-08T21:00:00-05:00\n"
    path.write_bytes(b"\xef\xbb\xbf" + rows.encode())
    assert load_qrels(path) == {"q1": {"osm:node/1": 2}}
    assert "skipped" not in capsys.readouterr().err


def test_a_qrels_file_that_isnt_utf8_is_a_clear_error(tmp_path):
    from engine.eval.qrels import QrelsError

    path = tmp_path / "qrels.tsv"
    rows = "\t".join(QRELS_HEADER) + "\nq1\tosm:café\t2\towner\t2026-12-08T21:00:00-05:00\n"
    path.write_bytes(rows.encode("latin-1"))
    with pytest.raises(QrelsError, match="is not UTF-8"):
        load_qrels(path)
