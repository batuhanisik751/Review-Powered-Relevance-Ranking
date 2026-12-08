"""The `engine` command."""

from __future__ import annotations

import argparse
import sys
from importlib.metadata import version

from dotenv import load_dotenv

from engine.config import ConfigError, load_settings
from engine.db import DatabaseUnavailable, MigrationError, connect, migrate


def _parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="engine",
        description="Offline data loading, indexing and evaluation.",
    )
    parser.add_argument("--version", action="version", version=f"engine {version('rprr-engine')}")
    commands = parser.add_subparsers(dest="command", metavar="<command>")
    db = commands.add_parser("db", help="database tasks")
    db_commands = db.add_subparsers(dest="db_command", metavar="<db command>", required=True)
    db_commands.add_parser("migrate", help="apply new files in db/migrations")
    return parser


def _db_migrate() -> int:
    with connect(load_settings().database_url, autocommit=True) as conn:
        applied = migrate(conn)
    for name in applied:
        print(f"applied {name}")
    if not applied:
        print("database is up to date")
    return 0


def main(argv: list[str] | None = None) -> int:
    load_dotenv()
    parser = _parser()
    args = parser.parse_args(argv)
    try:
        if args.command is None:
            parser.print_help()
            return 0
        if args.command == "db" and args.db_command == "migrate":
            return _db_migrate()
        parser.error(f"unknown command {args.command}")
    except (ConfigError, DatabaseUnavailable, MigrationError) as exc:
        print(f"engine: {exc}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
