"""Connection errors must never show the password, however DATABASE_URL is written."""

import pytest

from engine.cli import main
from engine.db import DatabaseUnavailable, connect


@pytest.mark.parametrize(
    "url",
    [
        "postgresql://u:s3cret-pw@127.0.0.1:1/x",
        "postgresql://u:s3cret%2Fpw@127.0.0.1:1/x",  # percent-encoded / is fine
        "host=127.0.0.1 port=1 user=u password=s3cret-pw dbname=x",
    ],
)
def test_unreachable_db_error_hides_password(url):
    with pytest.raises(DatabaseUnavailable) as err:
        connect(url)
    message = str(err.value)
    assert "s3cret" not in message
    assert "make up" in message


@pytest.mark.parametrize(
    "url",
    [
        "postgresql://u:SECRETHEAD/SECRETTAIL@127.0.0.1:1/x",  # unencoded / in the password
        "postgresql://u:SECRETHEAD@SECRETTAIL@127.0.0.1:1/x",  # unencoded @ in the password
        "postgresql://u:SECRETHEAD?SECRETTAIL@127.0.0.1:1/x",  # unencoded ? in the password
    ],
)
def test_malformed_url_error_hides_password(url):
    with pytest.raises(DatabaseUnavailable) as err:
        connect(url)
    message = str(err.value)
    assert "SECRET" not in message
    assert "Percent-encode" in message


def test_cli_db_migrate_without_db_is_a_short_error(monkeypatch, capsys):
    monkeypatch.setenv("DATABASE_URL", "postgresql://u:s3cret-pw@127.0.0.1:1/x")
    assert main(["db", "migrate"]) == 1
    err = capsys.readouterr().err
    assert err.startswith("engine: could not connect")
    assert "Traceback" not in err
    assert "s3cret-pw" not in err
