import argparse

import pytest

from engine.cli import main
from engine.eval import cli as eval_cli


@pytest.mark.parametrize(
    "argv",
    [
        ["eval", "gate", "--max-drop", "nan"],
        ["eval", "gate", "--max-drop", "inf"],
        ["eval", "gate", "--max-drop", "-0.1"],
        ["eval", "latency", "--budget-ms", "nan"],
        ["eval", "latency", "--budget-ms", "-1"],
        ["eval", "latency", "--budget-ms", "0"],
        ["eval", "latency", "--requests", "0"],
        ["eval", "check", "--index-version", "-3"],
        ["eval", "label", "--index-version", "0"],
        ["inspect", "sample", "--n", "-1"],
        ["inspect", "sample", "--n", "0"],
    ],
)
def test_numbers_that_make_no_sense_are_refused_up_front(argv, capsys):
    # Review finding: --max-drop nan passed any fall, --budget-ms nan always passed, and
    # inspect --n -1 reached the database.
    with pytest.raises(SystemExit) as exit_info:
        main(argv)
    assert exit_info.value.code == 2
    assert "must be" in capsys.readouterr().err


def test_legacy_refuses_a_blank_query(capsys, monkeypatch):
    import engine.cli as cli

    monkeypatch.setattr(cli, "connect", lambda *a, **k: pytest.fail("reached the database"))
    assert main(["legacy", "--method", "tfidf", "--q", "   ", "--k", "2"]) == 1
    assert "--q must not be blank" in capsys.readouterr().err


def test_smoke_runs_with_both_folders_make_no_temp_folder(tmp_path, monkeypatch):
    # Review finding: a run on another query file always made an rprr-eval-smoke-* folder.
    monkeypatch.setattr(eval_cli.tempfile, "mkdtemp", lambda **k: pytest.fail("made a temp folder"))
    args = argparse.Namespace(
        queries=tmp_path / "other.yaml", runs_dir=tmp_path / "runs", reports_dir=tmp_path / "rep"
    )
    assert eval_cli.output_dirs(args) == (tmp_path / "runs", tmp_path / "rep")
