from engine.eval.pool import load_pool, pending, pool_pairs, update_pool
from engine.eval.systems import Run


def run(system, results):
    return Run(system, "dev", "2026-12-08T21:00:00-05:00", 3, "abc", {}, results)


def test_pool_is_union_of_top_depth():
    runs = [
        run("hybrid", {"q1": ["a", "b", "c"], "q2": ["x"]}),
        run("legacy_tfidf", {"q1": ["c", "d", "e"]}),
    ]
    assert pool_pairs(runs, depth=2) == {
        ("q1", "a"),
        ("q1", "b"),
        ("q1", "c"),
        ("q1", "d"),
        ("q2", "x"),
    }


def test_update_pool_never_removes(tmp_path):
    path = tmp_path / "pool.tsv"
    assert update_pool(path, {("q1", "a"), ("q1", "b")}) == 2
    assert update_pool(path, {("q1", "b"), ("q2", "c")}) == 1
    assert load_pool(path) == {("q1", "a"), ("q1", "b"), ("q2", "c")}
    lines = path.read_text().splitlines()
    assert lines[0] == "query_id\tplace_key"
    assert lines[1:] == sorted(lines[1:])


def test_pending_skips_labeled():
    pool = {("q1", "a"), ("q1", "b"), ("q2", "a")}
    assert pending(pool, {"q1": {"a": 0}}) == [("q1", "b"), ("q2", "a")]


def test_label_status_counts():
    from engine.eval.pool import label_status

    pool = {("q1", "osm:node/1"), ("q1", "overture:x"), ("q1", "gone"), ("q2", "a"), ("old", "a")}
    qrels = {"q1": {"osm:node/1": 2, "lost": 1}, "q2": {}}
    aliases = {"osm:node/1": "overture:x", "overture:x": "overture:x", "a": "a"}
    status = label_status(pool, qrels, aliases, {"q1", "q2"})
    # osm:node/1 and overture:x are one place now, already labeled through its member key.
    assert status.pending == [("q2", "a")]
    assert status.pool == 2 and status.labeled == 1
    assert status.missing == 1  # "gone" is in no place of the live version
    assert status.orphans == [("q1", "lost")]


def test_a_pool_file_without_its_header_keeps_its_first_pair(tmp_path):
    from engine.eval.pool import HEADER, load_pool, update_pool

    path = tmp_path / "pool.tsv"
    path.write_text("q01\tosm:node/1\nq02\tosm:node/2\n")
    assert load_pool(path) == {("q01", "osm:node/1"), ("q02", "osm:node/2")}
    update_pool(path, {("q03", "osm:node/3")})
    assert len(load_pool(path)) == 3
    assert path.read_text().splitlines()[0] == HEADER
