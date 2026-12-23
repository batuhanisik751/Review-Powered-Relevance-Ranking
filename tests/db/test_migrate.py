import pytest

from engine.cli import main
from engine.db import MigrationError, connect, migrate

TABLES = {
    "source",
    "index_version",
    "place",
    "chunk",
    "place_source",
    "feedback",
    "search_budget",
    "place_rating",
}


def test_migrate_is_idempotent(fresh_db_url):
    with connect(fresh_db_url, autocommit=True) as conn:
        assert migrate(conn) == [
            "0001_init.sql",
            "0002_place_keys_and_sources.sql",
            "0003_chunk_sources.sql",
            "0004_experiment_versions.sql",
            "0005_feedback.sql",
            "0006_search_budget.sql",
            "0007_town_from_osm.sql",
            "0008_place_rating.sql",
            "0009_opening_hours.sql",
        ]
        assert migrate(conn) == []
        tables = {
            row[0]
            for row in conn.execute(
                "select table_name from information_schema.tables where table_schema = 'public'"
            )
        }
        assert TABLES <= tables
        assert conn.execute("select 1 from pg_extension where extname = 'vector'").fetchone()


def test_edited_migration_is_refused(fresh_db_url, tmp_path):
    migration = tmp_path / "0001_a.sql"
    migration.write_text("create table a (id int);")
    with connect(fresh_db_url, autocommit=True) as conn:
        assert migrate(conn, tmp_path) == ["0001_a.sql"]
        migration.write_text("create table a (id bigint);")
        with pytest.raises(MigrationError, match="0001_a.sql"):
            migrate(conn, tmp_path)


def test_misnamed_migration_is_refused(fresh_db_url, tmp_path):
    (tmp_path / "init.sql").write_text("select 1;")
    with connect(fresh_db_url, autocommit=True) as conn:
        with pytest.raises(MigrationError, match="init.sql"):
            migrate(conn, tmp_path)


def test_failed_migration_rolls_back(fresh_db_url, tmp_path):
    (tmp_path / "0001_bad.sql").write_text("create table b (id int); select broken;")
    with connect(fresh_db_url, autocommit=True) as conn:
        with pytest.raises(MigrationError, match="0001_bad.sql"):
            migrate(conn, tmp_path)
        assert conn.execute("select to_regclass('b')").fetchone()[0] is None
        assert conn.execute("select count(*) from schema_migrations").fetchone()[0] == 0


def test_cli_db_migrate_reports_what_it_did(fresh_db_url, monkeypatch, capsys):
    monkeypatch.setenv("DATABASE_URL", fresh_db_url)
    assert main(["db", "migrate"]) == 0
    assert "applied 0001_init.sql" in capsys.readouterr().out
    assert main(["db", "migrate"]) == 0
    assert "database is up to date" in capsys.readouterr().out


def test_missing_migrations_folder_is_refused(fresh_db_url, tmp_path):
    with connect(fresh_db_url, autocommit=True) as conn:
        with pytest.raises(MigrationError, match="not found"):
            migrate(conn, tmp_path / "nope")


def test_duplicate_migration_number_is_refused(fresh_db_url, tmp_path):
    (tmp_path / "0001_a.sql").write_text("select 1;")
    (tmp_path / "0001_b.sql").write_text("select 1;")
    with connect(fresh_db_url, autocommit=True) as conn:
        with pytest.raises(MigrationError, match="share the number 0001"):
            migrate(conn, tmp_path)


def test_deleted_applied_migration_is_refused(fresh_db_url, tmp_path):
    migration = tmp_path / "0001_a.sql"
    migration.write_text("create table a (id int);")
    with connect(fresh_db_url, autocommit=True) as conn:
        migrate(conn, tmp_path)
        migration.unlink()
        with pytest.raises(MigrationError, match="0001_a.sql already ran"):
            migrate(conn, tmp_path)


def test_non_utf8_migration_is_refused(fresh_db_url, tmp_path):
    (tmp_path / "0001_a.sql").write_bytes(b"select '\xff';")
    with connect(fresh_db_url, autocommit=True) as conn:
        with pytest.raises(MigrationError, match="not UTF-8"):
            migrate(conn, tmp_path)


def test_unexpected_schema_migrations_table_is_a_clear_error(fresh_db_url, tmp_path):
    (tmp_path / "0001_a.sql").write_text("select 1;")
    with connect(fresh_db_url, autocommit=True) as conn:
        conn.execute("create table schema_migrations (x int)")
        with pytest.raises(MigrationError, match="migration failed"):
            migrate(conn, tmp_path)
