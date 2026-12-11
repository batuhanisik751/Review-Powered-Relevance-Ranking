"""Settings from the environment, and the shared JSON config in config/."""

from __future__ import annotations

import json
import os
from collections.abc import Mapping
from dataclasses import dataclass
from pathlib import Path

import psycopg
from psycopg.conninfo import conninfo_to_dict

REPO_ROOT = Path(__file__).resolve().parents[1]
CONFIG_DIR = REPO_ROOT / "config"
LOCAL_HOSTS = {"localhost", "127.0.0.1", "::1"}


class ConfigError(RuntimeError):
    """A setting or config file is missing or unreadable."""


@dataclass(frozen=True)
class Settings:
    database_url: str
    data_dir: Path


def load_env() -> None:
    """Load settings into the process environment: from the file ENV_FILE names when it is
    set (say `.env.neon`, for the hosted database), else from `.env` as before. ENV_FILE's
    values win over the shell's, so a run aimed at another database can't fall back to
    the local one. Values are never printed."""
    from dotenv import load_dotenv

    named = os.environ.get("ENV_FILE", "").strip()
    if not named:
        load_dotenv()
        return
    path = Path(named)
    if not path.is_file():
        raise ConfigError(f"ENV_FILE {path} doesn't exist")
    load_dotenv(path, override=True)


def load_settings(env: Mapping[str, str] | None = None) -> Settings:
    """Read settings from `env` (default: the process environment)."""
    env = os.environ if env is None else env
    database_url = env.get("DATABASE_URL", "").strip()
    if not database_url:
        raise ConfigError(
            "DATABASE_URL is not set. Copy .env.example to .env (make up does this) "
            "or set it in the environment."
        )
    return Settings(database_url=database_url, data_dir=load_data_dir(env))


def load_data_dir(env: Mapping[str, str] | None = None) -> Path:
    """Where raw snapshots, caches and models live (DATA_DIR, default ./data)."""
    env = os.environ if env is None else env
    return Path(env.get("DATA_DIR") or REPO_ROOT / "data")


def load_json_config(name: str) -> dict:
    """Load config/<name>.json, which the web app reads too."""
    path = CONFIG_DIR / f"{name}.json"
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except FileNotFoundError:
        raise ConfigError(f"config file {path.name} not found in {CONFIG_DIR}") from None
    except json.JSONDecodeError as exc:
        raise ConfigError(f"config file {path.name} is not valid JSON: {exc}") from None


def load_test_database_url(env: Mapping[str, str] | None = None) -> str:
    """The Postgres server that DB tests may create and drop databases on.

    TEST_DATABASE_URL if set. Otherwise DATABASE_URL, but only when it points at this
    machine, so tests never create or drop databases on a hosted server by accident.
    """
    env = os.environ if env is None else env
    explicit = env.get("TEST_DATABASE_URL", "").strip()
    if explicit:
        return explicit
    database_url = load_settings(env).database_url
    try:
        info = conninfo_to_dict(database_url)
    except psycopg.ProgrammingError:
        raise ConfigError("DATABASE_URL is not a valid Postgres connection string") from None
    hosts = [h for h in (info.get("host") or "").split(",") if h]
    addrs = [a for a in (info.get("hostaddr") or "").split(",") if a]
    local = all(h in LOCAL_HOSTS or h.startswith("/") for h in hosts) and all(
        a in LOCAL_HOSTS for a in addrs
    )
    if not local:
        raise ConfigError(
            "DB tests only run against a Postgres on this machine, and DATABASE_URL points "
            "elsewhere. Set TEST_DATABASE_URL to a server where tests may create and drop "
            "databases."
        )
    return database_url
