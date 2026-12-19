"""The website's database role: reads every table, adds votes and ratings, counts searches,
nothing else."""

import pytest
from psycopg import errors, sql

from engine.db import GrantError, _table_writes, connect, database_size, grant_site, migrate

# Roles belong to the whole server, not one database, so the tests use one fixed role
# and leave it in place (the local and CI servers are throwaway).
ROLE = "rprr_site_test"


@pytest.fixture
def conn(fresh_db_url):
    with connect(fresh_db_url, autocommit=True) as conn:
        migrate(conn)
        if not conn.execute("select 1 from pg_roles where rolname = %s", (ROLE,)).fetchone():
            conn.execute(sql.SQL("create role {} nologin").format(sql.Identifier(ROLE)))
        yield conn


def as_site(conn, statement: str, params=()):
    """Run one statement as the site role, then switch back."""
    with conn.transaction():
        conn.execute(sql.SQL("set local role {}").format(sql.Identifier(ROLE)))
        return (
            conn.execute(statement, params).fetchall()
            if statement.lstrip().startswith("select")
            else conn.execute(statement, params)
        )


def tables(conn) -> list[str]:
    rows = conn.execute(
        "select tablename from pg_tables where schemaname = 'public' order by tablename"
    ).fetchall()
    return [r[0] for r in rows]


def test_site_role_reads_every_table(conn):
    grant_site(conn, ROLE)
    for table in tables(conn):
        as_site(conn, f"select count(*) from {table}")


def test_site_role_can_vote_and_nothing_else(conn):
    grant_site(conn, ROLE)
    as_site(conn, "insert into feedback (query, place_key, vote) values ('pizza', 'osm:node/1', 1)")
    assert conn.execute("select count(*) from feedback").fetchone()[0] == 1
    for statement in (
        "insert into source (id, name, license, attribution, url) values ('x','x','x','x','x')",
        "update feedback set vote = -1",
        "delete from feedback",
        "insert into index_version (embed_model, dim) values ('fake', 384)",
    ):
        with pytest.raises(errors.InsufficientPrivilege):
            as_site(conn, statement)


def test_site_role_can_count_searches_and_nothing_more(conn):
    grant_site(conn, ROLE)
    claim = (
        "insert into search_budget (day, used) values ('2026-12-11', 1) "
        "on conflict (day) do update set used = search_budget.used + 1 returning used"
    )
    as_site(conn, claim)
    as_site(conn, claim)
    assert conn.execute("select used from search_budget").fetchone()[0] == 2
    for statement in ("delete from search_budget", "truncate search_budget"):
        with pytest.raises(errors.InsufficientPrivilege):
            as_site(conn, statement)
    # grant_site's own check found nothing beyond these four.
    assert sorted(_table_writes(conn, ROLE)) == [
        ("feedback", "INSERT"),
        ("place_rating", "INSERT"),
        ("search_budget", "INSERT"),
        ("search_budget", "UPDATE"),
    ]


def test_site_role_can_add_and_read_ratings_but_not_change_them(conn):
    grant_site(conn, ROLE)
    as_site(
        conn,
        "insert into place_rating (place_key, source_keys, stars) "
        "values ('osm:node/1', '{osm:node/1}', 4)",
    )
    assert as_site(conn, "select stars from place_rating") == [(4,)]
    for statement in (
        "update place_rating set stars = 5",
        "delete from place_rating",
        "truncate place_rating",
    ):
        with pytest.raises(errors.InsufficientPrivilege):
            as_site(conn, statement)


def test_site_role_reads_tables_made_later(conn):
    grant_site(conn, ROLE)
    conn.execute("create table later_table (id int)")
    as_site(conn, "select count(*) from later_table")


def test_site_role_statement_timeout_is_3s(conn):
    grant_site(conn, ROLE)
    row = conn.execute("select rolconfig from pg_roles where rolname = %s", (ROLE,)).fetchone()
    assert "statement_timeout=3s" in (row[0] or [])


def test_grant_site_is_idempotent(conn):
    grant_site(conn, ROLE)
    grant_site(conn, ROLE)
    as_site(conn, "select count(*) from place")


@pytest.mark.parametrize("bad", ["Site", "site; drop table place", "", "a" * 64, "1site"])
def test_grant_site_rejects_a_bad_role_name(conn, bad):
    with pytest.raises(ValueError, match="role name"):
        grant_site(conn, bad)


def test_grant_site_needs_an_existing_role(conn):
    with pytest.raises(GrantError, match="doesn't exist"):
        grant_site(conn, "rprr_no_such_role")


def test_database_size_is_in_bytes(conn):
    size = database_size(conn)
    assert isinstance(size, int) and size > 1_000_000


def test_grant_site_and_size_commands(conn, fresh_db_url, monkeypatch, capsys):
    from engine.cli import main

    monkeypatch.setenv("DATABASE_URL", fresh_db_url)
    assert main(["db", "grant-site", ROLE]) == 0
    out = capsys.readouterr().out
    assert f"granted {ROLE}" in out and "adds votes and ratings" in out
    assert main(["db", "size"]) == 0
    out = capsys.readouterr().out
    assert " MB" in out and "postgresql://" not in out


# Neon puts roles made in its console into neon_superuser, which reads and writes every
# table; such a role must never be the site's (docs/RUNBOOK.md makes it with SQL).
WIDE = "rprr_site_wide_test"


def test_grant_site_refuses_a_role_that_can_write_everything(conn):
    if not conn.execute("select 1 from pg_roles where rolname = %s", (WIDE,)).fetchone():
        conn.execute(sql.SQL("create role {} nologin").format(sql.Identifier(WIDE)))
    conn.execute(sql.SQL("grant pg_write_all_data to {}").format(sql.Identifier(WIDE)))
    with pytest.raises(GrantError, match="can write every table"):
        grant_site(conn, WIDE)


def test_grant_site_refuses_a_role_that_can_make_roles(conn):
    name = "rprr_site_createrole_test"
    if not conn.execute("select 1 from pg_roles where rolname = %s", (name,)).fetchone():
        conn.execute(sql.SQL("create role {} nologin createrole").format(sql.Identifier(name)))
    with pytest.raises(GrantError, match="can create roles"):
        grant_site(conn, name)


# grant_site used to only add privileges: a write right given to the role earlier stayed
# (checklist E75). It now takes back every write but votes, and refuses what it can't.
def test_grant_site_takes_away_other_write_rights(conn):
    name = sql.Identifier(ROLE)
    conn.execute(sql.SQL("grant update, delete on place to {}").format(name))
    conn.execute(sql.SQL("grant insert on source to {}").format(name))
    conn.execute(sql.SQL("grant update (vote) on feedback to {}").format(name))
    conn.execute(sql.SQL("grant truncate on chunk to {}").format(name))
    default_insert = "alter default privileges in schema public grant insert on tables to {}"
    conn.execute(sql.SQL(default_insert).format(name))
    grant_site(conn, ROLE)
    conn.execute("create table later_table (id int)")
    for statement in (
        "update place set name = name",
        "delete from place",
        "insert into source (id, name, license, attribution, url) values ('x','x','x','x','x')",
        "update feedback set vote = -1",
        "truncate chunk",
        "insert into later_table values (1)",
    ):
        with pytest.raises(errors.InsufficientPrivilege):
            as_site(conn, statement)
    as_site(conn, "insert into feedback (query, place_key, vote) values ('pizza', 'osm:node/1', 1)")


def _role(conn, name: str, options: str = "nologin") -> sql.Identifier:
    if not conn.execute("select 1 from pg_roles where rolname = %s", (name,)).fetchone():
        conn.execute(sql.SQL("create role {} " + options).format(sql.Identifier(name)))
    return sql.Identifier(name)


def test_grant_site_refuses_writes_it_cannot_take_away(conn):
    member = _role(conn, "rprr_site_member_test")
    writer = _role(conn, "rprr_writer_test")
    conn.execute(sql.SQL("grant {} to {}").format(writer, member))
    conn.execute(sql.SQL("grant update on place to {}").format(writer))
    with pytest.raises(GrantError, match="can still UPDATE place"):
        grant_site(conn, "rprr_site_member_test")


def test_grant_site_refuses_a_role_that_owns_a_table(conn):
    owner = _role(conn, "rprr_site_owner_test")
    conn.execute(sql.SQL("alter table feedback owner to {}").format(owner))
    with pytest.raises(GrantError, match="owns feedback"):
        grant_site(conn, "rprr_site_owner_test")
