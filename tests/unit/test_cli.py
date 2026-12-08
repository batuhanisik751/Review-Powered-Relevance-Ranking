import pytest

from engine.cli import main


def test_cli_version(capsys):
    with pytest.raises(SystemExit) as exit_info:
        main(["--version"])
    assert exit_info.value.code == 0
    assert capsys.readouterr().out.strip() == "engine 0.1.0"


def test_models_fetch_unknown_key_downloads_nothing(capsys, monkeypatch):
    import engine.index.embed as embed

    monkeypatch.setattr(embed, "fetch_model", lambda *a: pytest.fail("downloaded"))
    assert main(["models", "fetch", "nope"]) == 1
    assert "unknown model 'nope'" in capsys.readouterr().err


def test_models_fetch_all_and_default(capsys, monkeypatch, tmp_path):
    import engine.index.embed as embed

    fetched = []
    monkeypatch.setenv("DATA_DIR", str(tmp_path))
    monkeypatch.setattr(embed, "fetch_model", lambda key, d: fetched.append((key, d)) or d / key)
    assert main(["models", "fetch", "--all"]) == 0
    assert [k for k, _ in fetched] == ["minilm", "arctic-s", "granite-small"]
    assert {d for _, d in fetched} == {tmp_path / "models"}
    fetched.clear()
    assert main(["models", "fetch"]) == 0
    assert [k for k, _ in fetched] == ["minilm"]
