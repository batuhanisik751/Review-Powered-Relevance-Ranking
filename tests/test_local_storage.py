"""scripts/local_storage.sh (E79): under an iCloud-synced Desktop, the large regenerable
folders become links, so iCloud doesn't sync them or make "X 2" copies inside them."""

import os
import shutil
import subprocess
from pathlib import Path

SCRIPT = Path(__file__).resolve().parent.parent / "scripts" / "local_storage.sh"


def run_in(home: Path, store: Path) -> Path:
    repo = home / "Desktop" / "project"
    (repo / "scripts").mkdir(parents=True)
    (repo / "web").mkdir()
    shutil.copy(SCRIPT, repo / "scripts" / "local_storage.sh")
    env = {**os.environ, "HOME": str(home), "RPRR_LOCAL_STORE": str(store)}
    done = subprocess.run(
        ["bash", str(repo / "scripts" / "local_storage.sh")],
        env=env,
        capture_output=True,
        text=True,
    )
    assert done.returncode == 0, done.stderr
    return repo


def test_the_site_model_folder_is_kept_out_of_icloud(tmp_path):
    repo = run_in(tmp_path / "home", tmp_path / "store")
    models = repo / "web" / "models"
    assert models.is_symlink()
    # Inside web/, so the site's build still finds the files; iCloud skips *.nosync.
    assert os.readlink(models) == "models.nosync"
    assert (repo / "web" / "models.nosync").is_dir()


def test_the_other_folders_are_still_linked(tmp_path):
    repo = run_in(tmp_path / "home", tmp_path / "store")
    for path in (".venv", "data", "web/.next"):
        assert (repo / path).is_symlink(), path
