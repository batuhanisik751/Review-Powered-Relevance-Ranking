from datetime import datetime, timedelta, timezone

from engine.eval.label import _progress, decode_key, order_items, render_card, run_session
from engine.eval.places import PlaceCard
from engine.eval.pool import pending
from engine.eval.qrels import load_qrels
from engine.eval.queries import Query

WHEN = datetime(2026, 12, 8, 21, 0, tzinfo=timezone(timedelta(hours=-5)))
QUERIES = [
    Query("q1", "quiet cafe", "boston", ("vibe",), "dev", None),
    Query("q2", "ramen near me", "boston", ("cuisine",), "dev", (42.35, -71.07)),
]
POOL = {("q1", "a"), ("q1", "b"), ("q2", "a")}


def card(key):
    return PlaceCard(
        key=key,
        name=f"Place {key}",
        categories=["cafe"],
        address="1 Main St",
        attributes=["wifi"],
        snippet="A calm room with long tables.",
        osm_url="https://www.openstreetmap.org/?mlat=42.35&mlon=-71.05#map=19/42.35/-71.05",
        lat=42.35,
        lon=-71.05,
    )


CARDS = {("q1", "a"): card("a"), ("q1", "b"): card("b"), ("q2", "a"): card("a")}


def keys(*pressed):
    it = iter(pressed)

    def read_key():
        try:
            return next(it)
        except StopIteration:
            raise EOFError from None

    return read_key


def session(path, *pressed, shown=None):
    items = order_items(pending(POOL, load_qrels(path)), QUERIES)
    out = shown if shown is not None else []
    return run_session(items, QUERIES, CARDS, keys(*pressed), out.append, path, now=WHEN), out


def test_order_hides_system_and_rank():
    items = sorted(POOL)
    assert order_items(items, QUERIES) == order_items(list(reversed(items)), QUERIES)
    assert [q for q, _ in order_items(items, QUERIES)] == ["q1", "q1", "q2"]


def test_dev_queries_come_before_test_queries():
    # The dev grades are needed first (the refresh gate reads only dev), so every dev
    # place is asked before any test place, whatever the file order.
    queries = [
        Query("t1", "ramen", "boston", ("dish",), "test", None),
        Query("d1", "quiet cafe", "boston", ("vibe",), "dev", None),
        Query("d2", "pho", "boston", ("dish",), "dev", None),
    ]
    items = [("t1", "a"), ("d2", "b"), ("d1", "c"), ("t1", "d")]
    assert [q for q, _ in order_items(items, queries)] == ["d1", "d2", "t1", "t1"]


def test_progress_counts_the_dev_places_left():
    queries = [
        Query("d1", "quiet cafe", "boston", ("vibe",), "dev", None),
        Query("t1", "ramen", "boston", ("dish",), "test", None),
    ]
    items = order_items([("d1", "a"), ("d1", "b"), ("t1", "c")], queries)
    assert "2 dev places left" in _progress(items, queries, 0)
    assert "1 dev place left" in _progress(items, queries, 1)
    assert "dev places done" in _progress(items, queries, 2)


def test_card_shows_the_place_not_the_system():
    text = render_card(QUERIES[1], card("a"), "query 2 of 2")
    for expected in [
        "ramen near me",
        "near 42.35, -71.07",
        "Place a",
        "cafe",
        "wifi",
        "long tables",
        "openstreetmap.org",
        "query 2 of 2",
    ]:
        assert expected in text
    for hidden in ["hybrid", "lexical", "dense", "legacy", "rank", "score"]:
        assert hidden not in text.lower()


def test_session_resumes(tmp_path):
    path = tmp_path / "qrels.tsv"
    stats, shown = session(path, "2", "q")
    assert stats.graded == 1 and stats.stopped
    assert load_qrels(path) == {"q1": {"a": 2}}
    _, shown = session(path, "q")
    assert "Place b" in shown[0]


def test_back_regrades(tmp_path):
    path = tmp_path / "qrels.tsv"
    session(path, "1", "b", "3", "q")
    assert load_qrels(path) == {"q1": {"a": 3}}


def test_skip_leaves_no_row_and_comes_back(tmp_path):
    path = tmp_path / "qrels.tsv"
    stats, _ = session(path, "s", "0", "2")
    assert stats.skipped == 1 and stats.graded == 2 and not stats.stopped
    assert load_qrels(path) == {"q1": {"b": 0}, "q2": {"a": 2}}
    _, shown = session(path, "q")
    assert "Place a" in shown[0] and "quiet cafe" in shown[0]


def test_ctrl_c_keeps_grades(tmp_path):
    path = tmp_path / "qrels.tsv"

    def interrupted():
        pressed = iter(["3"])

        def read_key():
            try:
                return next(pressed)
            except StopIteration:
                raise KeyboardInterrupt from None

        return read_key

    items = order_items(pending(POOL, {}), QUERIES)
    stats = run_session(items, QUERIES, CARDS, interrupted(), lambda s: None, path, now=WHEN)
    assert stats.stopped and stats.graded == 1
    assert load_qrels(path) == {"q1": {"a": 3}}


def test_other_keys_are_ignored(tmp_path):
    path = tmp_path / "qrels.tsv"
    stats, _ = session(path, "x", "7", "1", "q")
    assert stats.graded == 1
    assert load_qrels(path) == {"q1": {"a": 1}}


def test_function_and_arrow_keys_grade_nothing():
    # A terminal sends Delete as ESC [ 3 ~ and F5 as ESC [ 1 5 ~: one read, ignored whole.
    for raw in (b"\x1b[3~", b"\x1b[2~", b"\x1b[15~", b"\x1b[A", b"\x1b", b"22", b""):
        assert decode_key(raw) == "", raw
    assert decode_key(b"2") == "2"
    assert decode_key(b"q") == "q"


def test_near_me_card_shows_distance_from_the_query_location():
    text = render_card(QUERIES[1], card("a"), "p")
    assert "1.6 km from the query's location" in text
    assert "km from" not in render_card(QUERIES[0], card("a"), "p")


def test_going_back_and_regrading_counts_one_label(tmp_path):
    # Review finding: "2, b, 3, q" said 2 saved and 1 left; one place was labeled.
    stats, _ = session(tmp_path / "qrels.tsv", "2", "b", "3", "q")
    assert stats.graded == 1
    assert load_qrels(tmp_path / "qrels.tsv") == {"q1": {"a": 3}}


def test_piped_input_is_read_a_whole_line_at_a_time(monkeypatch):
    # Review finding: only a line's first character counted, so "10" graded 1.
    import io
    import sys

    from engine.eval.label import terminal_key_reader

    monkeypatch.setattr(sys, "stdin", io.StringIO("10\nquit-later\n 2 \nq\n"))
    read = terminal_key_reader()
    assert [read(), read(), read(), read()] == ["10", "quit-later", "2", "q"]


def test_card_attributes_show_wheelchair_access():
    # E99: wheelchair access is stored as "yes", "limited" or "no", never true.
    from engine.eval.places import card_attributes

    assert card_attributes({"wifi": True, "delivery": False, "wheelchair": "yes"}) == [
        "wheelchair",
        "wifi",
    ]
    assert card_attributes({"wheelchair": "limited"}) == ["wheelchair (limited)"]
    assert card_attributes({"wheelchair": "no"}) == []
    assert card_attributes(None) == []
