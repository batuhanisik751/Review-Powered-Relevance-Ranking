"""The `engine` command."""

from __future__ import annotations

import argparse
import sys
from importlib.metadata import version

from dotenv import load_dotenv

from engine.config import ConfigError, load_data_dir, load_json_config, load_settings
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
    models = commands.add_parser("models", help="embedding models")
    model_commands = models.add_subparsers(
        dest="models_command", metavar="<models command>", required=True
    )
    fetch = model_commands.add_parser("fetch", help="download pinned model files into DATA_DIR")
    which = fetch.add_mutually_exclusive_group()
    which.add_argument(
        "key", nargs="?", help="model key from config/models.json (default: the default)"
    )
    which.add_argument("--all", action="store_true", help="every model in config/models.json")
    return parser


def _db_migrate() -> int:
    with connect(load_settings().database_url, autocommit=True) as conn:
        applied = migrate(conn)
    for name in applied:
        print(f"applied {name}")
    if not applied:
        print("database is up to date")
    return 0


def _models_fetch(key: str | None, every: bool) -> int:
    from engine.index.embed import fetch_model, model_spec

    config = load_json_config("models")
    keys = [m["key"] for m in config["models"]] if every else [key or config["default"]]
    for name in keys:
        model_spec(name)  # unknown keys fail before any download
    for name in keys:
        folder = fetch_model(name, load_data_dir() / "models")
        print(f"{name}: {folder}")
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
        if args.command == "models" and args.models_command == "fetch":
            return _models_fetch(args.key, args.all)
        parser.error(f"unknown command {args.command}")
    except (ConfigError, DatabaseUnavailable, MigrationError) as exc:
        print(f"engine: {exc}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
