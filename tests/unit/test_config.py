import pytest

from engine.config import (
    REPO_ROOT,
    ConfigError,
    load_json_config,
    load_settings,
    load_test_database_url,
)


def test_missing_database_url_is_a_clear_error():
    with pytest.raises(ConfigError) as err:
        load_settings({})
    message = str(err.value)
    assert "DATABASE_URL" in message
    assert ".env.example" in message


def test_settings_read_from_env(tmp_path):
    settings = load_settings({"DATABASE_URL": "postgresql://x@h/db", "DATA_DIR": str(tmp_path)})
    assert settings.database_url == "postgresql://x@h/db"
    assert settings.data_dir == tmp_path


def test_data_dir_defaults_to_repo_data():
    assert load_settings({"DATABASE_URL": "postgresql://x@h/db"}).data_dir == REPO_ROOT / "data"


def test_cities_config_has_boston():
    cities = {c["slug"]: c for c in load_json_config("cities")["cities"]}
    boston = cities["boston"]
    box, center = boston["bbox"], boston["center"]
    assert box["min_lon"] < center["lon"] < box["max_lon"]
    assert box["min_lat"] < center["lat"] < box["max_lat"]


def test_unknown_config_name_is_a_clear_error():
    with pytest.raises(ConfigError, match="nope.json"):
        load_json_config("nope")


def test_db_tests_refuse_a_remote_server():
    with pytest.raises(ConfigError, match="TEST_DATABASE_URL"):
        load_test_database_url({"DATABASE_URL": "postgresql://u:p@db.example.com/x"})


def test_db_tests_use_a_local_server():
    url = "postgresql://u:p@127.0.0.1:5436/x"
    assert load_test_database_url({"DATABASE_URL": url}) == url


def test_test_database_url_wins():
    env = {
        "DATABASE_URL": "postgresql://u:p@db.example.com/x",
        "TEST_DATABASE_URL": "postgresql://t@10.0.0.5/y",
    }
    assert load_test_database_url(env) == "postgresql://t@10.0.0.5/y"
