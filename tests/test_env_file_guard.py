"""The tests never reach the database a shell's ENV_FILE names.

The CLI tests point DATABASE_URL at a throwaway database and call main(), which loads the
file ENV_FILE names with override. With `ENV_FILE=.env.neon` exported in the shell, they
would roll back, migrate or drop versions on the hosted database instead.
"""

import os

from engine.config import load_env

TEST_URL = "postgresql://test-only@127.0.0.1:1/test_only"


def test_main_keeps_the_test_database_when_env_file_is_exported(monkeypatch):
    monkeypatch.setenv("DATABASE_URL", TEST_URL)
    load_env()  # what main() does first
    assert os.environ["DATABASE_URL"] == TEST_URL
