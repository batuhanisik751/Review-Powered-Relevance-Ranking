"""Postgres connection and the migration runner."""

from __future__ import annotations

import hashlib
import re
from pathlib import Path

import psycopg
from psycopg import sql
from psycopg.conninfo import conninfo_to_dict

from engine.config import REPO_ROOT

MIGRATIONS_DIR = REPO_ROOT / "db" / "migrations"
MIGRATION_NAME = re.compile(r"^\d{4}_[a-z0-9_]+\.sql$")
_MIGRATION_LOCK = 4_200_2025  # arbitrary advisory-lock key, so two migrate runs can't interleave
_URL_SCHEMES = ("postgresql://", "postgres://")
_MALFORMED = (
    "could not connect: DATABASE_URL looks malformed. "
    "Percent-encode special characters such as / @ ? # in the password."
)


class DatabaseUnavailable(RuntimeError):
    """Postgres can't be reached. The message never contains the password."""


class GrantError(RuntimeError):
    """The website's role can't be granted its access."""


class MigrationError(RuntimeError):
    """A migration file is misnamed, missing, was edited after it ran, or failed."""


def _raw_password(database_url: str) -> str | None:
    """The password exactly as written in a URL-style DATABASE_URL.

    Raises DatabaseUnavailable, before any connection attempt, when an unencoded
    / @ ? or # in the password would make libpq read part of it as the host.
    """
    scheme = next((s for s in _URL_SCHEMES if database_url.startswith(s)), None)
    if scheme is None:
        return None  # key=value form: libpq parses the password field itself
    rest = database_url[len(scheme) :]
    authority = re.split(r"[/?#]", rest, maxsplit=1)[0]
    if authority.count("@") > 1 or ("@" in rest and "@" not in authority):
        raise DatabaseUnavailable(_MALFORMED)
    userinfo = authority.rpartition("@")[0]
    return userinfo.partition(":")[2] or None


def connect(database_url: str, *, autocommit: bool = False) -> psycopg.Connection:
    """Open a connection, turning failures into a short, password-free message."""
    raw_password = _raw_password(database_url)
    try:
        info = conninfo_to_dict(database_url)
    except psycopg.ProgrammingError:
        raise DatabaseUnavailable(_MALFORMED) from None
    secrets = [s for s in (raw_password, info.get("password")) if s]

    def scrub(text: str) -> str:
        for secret in secrets:
            text = text.replace(secret, "***")
        return text

    try:
        return psycopg.connect(database_url, autocommit=autocommit, connect_timeout=5)
    except psycopg.ProgrammingError:
        raise DatabaseUnavailable(_MALFORMED) from None
    except psycopg.OperationalError as exc:
        where = scrub(f"{info.get('host') or 'localhost'}:{info.get('port') or '5432'}")
        reason = scrub(str(exc).strip().splitlines()[0])
        raise DatabaseUnavailable(
            f"could not connect to Postgres at {where} ({reason}). "
            "Check that it is running (`make up`) and that DATABASE_URL in .env is right."
        ) from None


def _migration_files(migrations_dir: Path) -> list[Path]:
    if not migrations_dir.is_dir():
        raise MigrationError(f"migrations folder {migrations_dir} not found")
    files = sorted(migrations_dir.glob("*.sql"))
    numbers: dict[str, str] = {}
    for path in files:
        if not MIGRATION_NAME.match(path.name):
            raise MigrationError(
                f"{path.name} doesn't match NNNN_name.sql (lowercase), so it can't be ordered"
            )
        number = path.name[:4]
        if number in numbers:
            raise MigrationError(f"{numbers[number]} and {path.name} share the number {number}")
        numbers[number] = path.name
    return files


def _apply(conn: psycopg.Connection, files: list[Path]) -> list[str]:
    conn.execute(
        """
        create table if not exists schema_migrations (
            filename text primary key,
            sha256 text not null,
            applied_at timestamptz not null default now()
        )
        """
    )
    done = dict(conn.execute("select filename, sha256 from schema_migrations").fetchall())
    gone = sorted(set(done) - {path.name for path in files})
    if gone:
        raise MigrationError(
            f"{', '.join(gone)} already ran on this database but the file is gone. "
            "Restore it; applied migrations must stay in db/migrations."
        )
    applied: list[str] = []
    for path in files:
        body = path.read_bytes()
        digest = hashlib.sha256(body).hexdigest()
        if path.name in done:
            if done[path.name] != digest:
                raise MigrationError(
                    f"{path.name} changed after it was applied. "
                    "Add a new migration instead of editing an old one."
                )
            continue
        try:
            sql_text = body.decode("utf-8")
        except UnicodeDecodeError:
            raise MigrationError(f"{path.name} is not UTF-8 text") from None
        try:
            with conn.transaction():
                conn.execute(sql_text)
                conn.execute(
                    "insert into schema_migrations (filename, sha256) values (%s, %s)",
                    (path.name, digest),
                )
        except psycopg.Error as exc:
            raise MigrationError(f"{path.name} failed: {exc}") from exc
        applied.append(path.name)
    return applied


def migrate(conn: psycopg.Connection, migrations_dir: Path = MIGRATIONS_DIR) -> list[str]:
    """Apply new migrations in filename order. Returns the filenames applied.

    Each file runs in its own transaction together with its schema_migrations row,
    so a failed file leaves no trace. A file edited after it was applied is refused.
    """
    files = _migration_files(migrations_dir)
    try:
        conn.autocommit = True
        conn.execute("select pg_advisory_lock(%s)", (_MIGRATION_LOCK,))
    except psycopg.Error as exc:
        raise MigrationError(f"could not start migrating: {exc}") from exc
    try:
        return _apply(conn, files)
    except psycopg.Error as exc:
        raise MigrationError(f"migration failed: {exc}") from exc
    finally:
        if not conn.closed:
            try:
                conn.execute("select pg_advisory_unlock(%s)", (_MIGRATION_LOCK,))
            except psycopg.Error:
                pass  # the lock ends with the session anyway; keep the original error


SITE_ROLE = re.compile(r"[a-z_][a-z0-9_]{0,62}")


# What the site may write: votes, ratings and the day's search count. Every other write
# right is taken back.
SITE_WRITES = {
    ("feedback", "INSERT"),
    ("place_rating", "INSERT"),
    ("search_budget", "INSERT"),
    ("search_budget", "UPDATE"),
}
WRITE_PRIVILEGES = ("INSERT", "UPDATE", "DELETE", "TRUNCATE", "TRIGGER", "REFERENCES")


def grant_site(conn: psycopg.Connection, role: str) -> None:
    """Give the website's role what it needs and nothing more: read every table (and any
    a later migration adds), add votes to feedback, add ratings to place_rating, count the
    day's searches in
    search_budget, and a 3 s statement timeout on the role itself, which holds even where a
    connection pooler drops the client's startup setting. Write rights given to it earlier
    are taken back, and a write it still has some other way (through another role, or
    PUBLIC) is refused. Safe to run again. The role and its password are made by the owner;
    this never handles one.
    """
    if not SITE_ROLE.fullmatch(role):
        raise ValueError(f"bad role name {role!r}: use lowercase letters, digits and _")
    if not conn.execute("select 1 from pg_roles where rolname = %s", (role,)).fetchone():
        raise GrantError(f"role {role} doesn't exist; create it first (docs/RUNBOOK.md)")
    wide = _too_powerful(conn, role)
    if wide:
        raise GrantError(
            f"role {role} {wide}, so it can't be the site's; make it with SQL "
            "(CREATE ROLE ... WITH LOGIN PASSWORD ...), not in Neon's console, which "
            "puts roles in neon_superuser (docs/RUNBOOK.md)"
        )
    owned = _owned_tables(conn, role)
    if owned:
        raise GrantError(
            f"role {role} owns {', '.join(owned)}, so it can change them however it likes; "
            "give them back to the writer (ALTER TABLE ... OWNER TO ...) first"
        )
    name = sql.Identifier(role)
    writes = ", ".join(WRITE_PRIVILEGES).lower()
    for statement in (
        f"revoke {writes} on all tables in schema public from {{}}",
        "revoke create on schema public from {}",
        f"alter default privileges in schema public revoke {writes} on tables from {{}}",
        "grant usage on schema public to {}",
        "grant select on all tables in schema public to {}",
        "grant insert on feedback to {}",
        "grant insert on place_rating to {}",
        "grant insert, update on search_budget to {}",
        "alter default privileges in schema public grant select on tables to {}",
        "alter role {} set statement_timeout = '3s'",
    ):
        conn.execute(sql.SQL(statement).format(name))
    extra = [w for w in _table_writes(conn, role) if w not in SITE_WRITES]
    if extra:
        what = ", ".join(f"{privilege} {table}" for table, privilege in extra)
        raise GrantError(
            f"role {role} can still {what} through another role or PUBLIC; "
            "take that away first, then run grant-site again"
        )


def _owned_tables(conn: psycopg.Connection, role: str) -> list[str]:
    rows = conn.execute(
        "select tablename from pg_tables where schemaname = 'public' and tableowner = %s "
        "order by tablename",
        (role,),
    ).fetchall()
    return [r[0] for r in rows]


def _table_writes(conn: psycopg.Connection, role: str) -> list[tuple[str, str]]:
    """Every (table, privilege) write the role holds on public tables, however it got it:
    directly, by column, through a role it belongs to, or from PUBLIC."""
    rows = conn.execute(
        """
        select c.relname, p.privilege
        from pg_class c
        join pg_namespace n on n.oid = c.relnamespace
        cross join unnest(%s::text[]) as p(privilege)
        where n.nspname = 'public' and c.relkind in ('r', 'p')
          and (has_table_privilege(%s, c.oid, p.privilege)
               or (p.privilege in ('INSERT', 'UPDATE', 'REFERENCES')
                   and has_any_column_privilege(%s, c.oid, p.privilege)))
        order by 1, 2
        """,
        (list(WRITE_PRIVILEGES), role, role),
    ).fetchall()
    return [(r[0], r[1]) for r in rows]


def _too_powerful(conn: psycopg.Connection, role: str) -> str | None:
    """Why the role has more power than a website should, or None."""
    row = conn.execute(
        """
        select r.rolsuper, r.rolcreaterole, r.rolbypassrls,
               pg_has_role(r.oid, 'pg_write_all_data', 'MEMBER'),
               exists (select 1 from pg_roles s where s.rolname = 'neon_superuser'
                       and pg_has_role(r.oid, s.oid, 'MEMBER'))
        from pg_roles r where r.rolname = %s
        """,
        (role,),
    ).fetchone()
    superuser, createrole, bypassrls, write_all, neon_superuser = row
    if superuser or neon_superuser:
        return "is a superuser (or in neon_superuser)"
    if write_all:
        return "can write every table (pg_write_all_data)"
    if createrole:
        return "can create roles"
    if bypassrls:
        return "bypasses row-level security"
    return None


def database_size(conn: psycopg.Connection) -> int:
    """The current database's size on disk, in bytes."""
    return int(conn.execute("select pg_database_size(current_database())").fetchone()[0])
