"""Shared fixtures. DB tests get a throwaway database, never the dev one."""

import uuid

import pytest
from dotenv import load_dotenv
from psycopg import sql
from psycopg.conninfo import make_conninfo

from engine.config import load_test_database_url
from engine.db import connect

load_dotenv()


class HiddenConninfo(str):
    """A connection string that pytest's failure output shows without the password."""

    def __repr__(self) -> str:
        return "'<test database conninfo>'"


@pytest.fixture
def fresh_db_url():
    """Create an empty database on a local (or TEST_DATABASE_URL) server, then drop it."""
    admin_url = load_test_database_url()
    name = f"rprr_test_{uuid.uuid4().hex[:8]}"
    with connect(admin_url, autocommit=True) as admin:
        admin.execute(sql.SQL("create database {}").format(sql.Identifier(name)))
    try:
        yield HiddenConninfo(make_conninfo(admin_url, dbname=name))
    finally:
        with connect(admin_url, autocommit=True) as admin:
            admin.execute(
                sql.SQL("drop database if exists {} with (force)").format(sql.Identifier(name))
            )
