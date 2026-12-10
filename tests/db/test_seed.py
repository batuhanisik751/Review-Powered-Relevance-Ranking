from pathlib import Path

import pytest
from psycopg import sql
from psycopg.conninfo import make_conninfo

from engine.cli import _parser
from engine.config import REPO_ROOT, ConfigError, load_test_database_url
from engine.db import connect, migrate
from engine.seed import load_seed, seed_test_database
from engine.sources.base import load_city
from tests.db.test_build import FakeEmbedder

BOSTON = load_city("boston")
E2E_SEED = REPO_ROOT / "tests" / "fixtures" / "e2e_seed.json"
PAGE_SIZE = 20  # web/lib/site/limits.ts: the e2e suite pages to page 2


def test_seed_test_refuses_non_test_database(fresh_db_url):
    with connect(fresh_db_url, autocommit=True) as conn:
        migrate(conn)
        with pytest.raises(ConfigError, match="_test"):
            seed_test_database(conn, BOSTON, FakeEmbedder())
        assert conn.execute("select count(*) from index_version").fetchone()[0] == 0


def test_seed_test_builds_live_version():
    admin_url = load_test_database_url()
    name = "rprr_seed_check_test"
    drop = sql.SQL("drop database if exists {} with (force)").format(sql.Identifier(name))
    with connect(admin_url, autocommit=True) as admin:
        admin.execute(drop)
        admin.execute(sql.SQL("create database {}").format(sql.Identifier(name)))
    try:
        with connect(make_conninfo(admin_url, dbname=name), autocommit=True) as conn:
            migrate(conn)
            report = seed_test_database(conn, BOSTON, FakeEmbedder())
            places, texts = load_seed()
            assert report.places == len(places) == 7
            row = conn.execute(
                "select count(*) from chunk where source_ref = %s", ("Test/Page#Lantern Room",)
            ).fetchone()
            assert row[0] == len(texts) == 1
            assert conn.execute(
                "select status from index_version where id = %s", (report.version_id,)
            ).fetchone() == ("live",)
    finally:
        with connect(admin_url, autocommit=True) as admin:
            admin.execute(drop)


def test_e2e_seed_has_a_second_page_and_an_awkward_key():
    places, texts = load_seed(E2E_SEED)
    assert len(places) > PAGE_SIZE
    keys = [f"{p.source_id}:{p.source_place_id}" for p in places]
    assert len(set(keys)) == len(keys)
    # Review Focus 5: a Wikivoyage key with "#", "/", spaces and an accent, with its text.
    awkward = [k for k in keys if k.startswith("wikivoyage:") and all(c in k for c in "#/ é")]
    assert len(awkward) == 1
    assert [t.source_place_id for t in texts if t.source_id == "wikivoyage"] == [
        awkward[0].removeprefix("wikivoyage:")
    ]


def test_seed_test_takes_another_seed_file():
    args = _parser().parse_args(["db", "seed-test", "--seed", "tests/fixtures/e2e_seed.json"])
    assert args.seed == Path("tests/fixtures/e2e_seed.json")
    assert _parser().parse_args(["db", "seed-test"]).seed is None

    admin_url = load_test_database_url()
    name = "rprr_seed_e2e_check_test"
    drop = sql.SQL("drop database if exists {} with (force)").format(sql.Identifier(name))
    with connect(admin_url, autocommit=True) as admin:
        admin.execute(drop)
        admin.execute(sql.SQL("create database {}").format(sql.Identifier(name)))
    try:
        with connect(make_conninfo(admin_url, dbname=name), autocommit=True) as conn:
            migrate(conn)
            report = seed_test_database(conn, BOSTON, FakeEmbedder(), seed=E2E_SEED)
            places, _ = load_seed(E2E_SEED)
            assert report.places == len(places)
    finally:
        with connect(admin_url, autocommit=True) as admin:
            admin.execute(drop)
