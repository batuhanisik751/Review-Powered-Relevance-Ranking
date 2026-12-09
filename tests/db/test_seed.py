import pytest
from psycopg import sql
from psycopg.conninfo import make_conninfo

from engine.config import ConfigError, load_test_database_url
from engine.db import connect, migrate
from engine.seed import load_seed, seed_test_database
from engine.sources.base import load_city
from tests.db.test_build import FakeEmbedder

BOSTON = load_city("boston")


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
