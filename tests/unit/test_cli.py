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


def test_index_build_experiment_flag(monkeypatch):
    import engine.cli as cli

    calls = []
    monkeypatch.setattr(cli, "_index_build", lambda *a, **kw: calls.append((a, kw)) or 0)
    assert main(["index", "build", "--city", "boston", "--model", "arctic-s", "--experiment"]) == 0
    assert calls[-1][1]["experiment"] is True
    assert main(["index", "build", "--city", "boston"]) == 0
    assert calls[-1][1]["experiment"] is False


def test_index_build_experiment_and_no_switch_conflict(capsys):
    with pytest.raises(SystemExit) as exit_info:
        main(["index", "build", "--city", "boston", "--experiment", "--no-switch"])
    assert exit_info.value.code == 2
    assert "not allowed with" in capsys.readouterr().err


def test_experiment_build_reads_the_live_snapshots(monkeypatch, tmp_path):
    from collections import Counter
    from contextlib import nullcontext
    from types import SimpleNamespace

    import engine.cli as cli
    import engine.index.build as build
    import engine.index.embed as embed
    import engine.ingest.snapshots as snaps
    from engine.sources.base import load_city

    boston = load_city("boston")
    live = {"osm": tmp_path / "osm" / "20261101T000000Z"}
    seen = {}

    def fake_gather(city, data_dir, sources=snaps.SOURCES, folders=None):
        seen.setdefault("folders", []).append(folders)
        notes = {"snapshots": {}, "fetched_at": {}, "skipped": {}, "merge": Counter(places=0)}
        return [], notes

    monkeypatch.setattr(snaps, "live_snapshots", lambda conn: (boston, live))
    monkeypatch.setattr(snaps, "gather", fake_gather)
    monkeypatch.setattr(embed, "Embedder", lambda *a, **kw: None)
    monkeypatch.setattr(build, "build_index", lambda *a, **kw: "report")
    monkeypatch.setattr(build, "format_report", lambda report: "report")
    monkeypatch.setattr(cli, "connect", lambda *a, **kw: nullcontext(object()))
    monkeypatch.setattr(cli, "load_settings", lambda: SimpleNamespace(database_url="x"))
    assert cli._index_build("boston", "arctic-s", False, experiment=True) == 0
    assert cli._index_build("boston", None, False) == 0
    assert seen["folders"] == [live, None]  # an ordinary build reads the newest snapshots
