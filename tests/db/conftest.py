"""Fixtures for database tests."""

import uuid

import pytest
from psycopg import sql
from psycopg.conninfo import make_conninfo

from engine.config import load_test_database_url
from engine.db import connect, migrate
from engine.seed import seed_test_database
from engine.sources.base import load_city
from tests.db.test_build import FakeEmbedder

BOSTON = load_city("boston")


@pytest.fixture
def seeded():
    """The search seed in a throwaway database (the seed needs a name ending in _test)."""
    admin_url = load_test_database_url()
    name = f"rprr_eval_{uuid.uuid4().hex[:8]}_test"
    drop = sql.SQL("drop database if exists {} with (force)").format(sql.Identifier(name))
    with connect(admin_url, autocommit=True) as admin:
        admin.execute(sql.SQL("create database {}").format(sql.Identifier(name)))
    try:
        with connect(make_conninfo(admin_url, dbname=name), autocommit=True) as conn:
            migrate(conn)
            seed_test_database(conn, BOSTON, FakeEmbedder())
            yield conn
    finally:
        with connect(admin_url, autocommit=True) as admin:
            admin.execute(drop)
