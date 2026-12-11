"""One previous index version is kept, so a bad refresh can be switched back (decision 8.6)."""

import pytest

from engine.db import connect, migrate
from engine.index.build import BuildRefused, build_index, rollback
from tests.db.test_build import BOSTON, FakeEmbedder, live_version, sample_places

FIRST = {"osm": "2026-11-01T00:00:00+00:00"}
SECOND = {"osm": "2026-12-01T00:00:00+00:00"}


@pytest.fixture
def conn(fresh_db_url):
    with connect(fresh_db_url, autocommit=True) as conn:
        migrate(conn)
        yield conn


def statuses(conn):
    return dict(conn.execute("select id, status from index_version order by id").fetchall())


def osm_fetched_at(conn):
    row = conn.execute("select fetched_at from source where id = 'osm'").fetchone()
    return row[0].isoformat()


def test_switch_keeps_the_previous_version_retired(conn):
    first = build_index(conn, BOSTON, sample_places(), FakeEmbedder())
    second = build_index(conn, BOSTON, sample_places("b"), FakeEmbedder())
    assert statuses(conn) == {first.version_id: "retired", second.version_id: "live"}
    kept = conn.execute(
        "select count(*) from place where index_version = %s", (first.version_id,)
    ).fetchone()[0]
    assert kept == 2


def test_build_drops_the_retired_version_before_building(conn):
    first = build_index(conn, BOSTON, sample_places(), FakeEmbedder())
    second = build_index(conn, BOSTON, sample_places("b"), FakeEmbedder())
    third = build_index(conn, BOSTON, sample_places("c"), FakeEmbedder())
    assert statuses(conn) == {second.version_id: "retired", third.version_id: "live"}
    gone = conn.execute(
        "select count(*) from place where index_version = %s", (first.version_id,)
    ).fetchone()[0]
    assert gone == 0


def test_a_failed_build_still_drops_the_retired_version(conn):
    # The peak stays at two versions (live + building), as before: the cost is that a
    # failed refresh leaves nothing to roll back to, while the live version is untouched.
    build_index(conn, BOSTON, sample_places(), FakeEmbedder())
    second = build_index(conn, BOSTON, sample_places("b"), FakeEmbedder())
    with pytest.raises(RuntimeError, match="embedder failed"):
        build_index(conn, BOSTON, sample_places("c"), FakeEmbedder(fail_on_call=1))
    assert statuses(conn) == {second.version_id: "live"}


def test_rollback_swaps_live_and_retired(conn):
    first = build_index(conn, BOSTON, sample_places(), FakeEmbedder(), fetched_at=FIRST)
    second = build_index(conn, BOSTON, sample_places("b"), FakeEmbedder(), fetched_at=SECOND)
    assert osm_fetched_at(conn) == SECOND["osm"]

    assert rollback(conn) == first.version_id
    assert statuses(conn) == {first.version_id: "live", second.version_id: "retired"}
    assert osm_fetched_at(conn) == FIRST["osm"]

    # Rolling back again goes forward to the newer version.
    assert rollback(conn) == second.version_id
    assert live_version(conn) == second.version_id
    assert osm_fetched_at(conn) == SECOND["osm"]


def test_rollback_without_a_retired_version_fails(conn):
    first = build_index(conn, BOSTON, sample_places(), FakeEmbedder())
    with pytest.raises(BuildRefused, match="no previous version to roll back to"):
        rollback(conn)
    assert statuses(conn) == {first.version_id: "live"}


def test_rollback_needs_autocommit(fresh_db_url):
    with connect(fresh_db_url) as plain, pytest.raises(ValueError, match="autocommit"):
        rollback(plain)


def test_rollback_command(conn, fresh_db_url, monkeypatch, capsys):
    from engine.cli import main

    first = build_index(conn, BOSTON, sample_places(), FakeEmbedder())
    second = build_index(conn, BOSTON, sample_places("b"), FakeEmbedder())
    monkeypatch.setenv("DATABASE_URL", fresh_db_url)
    assert main(["index", "rollback"]) == 0
    out = capsys.readouterr().out
    assert f"index version {first.version_id} is live again" in out
    assert f"version {second.version_id} is kept" in out


def test_rollback_command_says_what_another_rollback_does(conn, fresh_db_url, monkeypatch, capsys):
    """Rollback swaps the live and kept versions, so the second one goes back, not forward
    (checklist E73)."""
    from engine.cli import main

    first = build_index(conn, BOSTON, sample_places(), FakeEmbedder())
    second = build_index(conn, BOSTON, sample_places("b"), FakeEmbedder())
    monkeypatch.setenv("DATABASE_URL", fresh_db_url)

    assert main(["index", "rollback"]) == 0
    out = capsys.readouterr().out
    assert (
        f"index version {first.version_id} is live again; version {second.version_id} is kept, "
        f"so another rollback switches back to it" in out
    )

    assert main(["index", "rollback"]) == 0
    out = capsys.readouterr().out
    assert (
        f"index version {second.version_id} is live again; version {first.version_id} is kept, "
        f"so another rollback switches back to it" in out
    )
    assert "forward" not in out
