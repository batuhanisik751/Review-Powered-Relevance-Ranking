"""The refresh (decision 8.1): the site's own model is fetched before the eval gate starts
the site (E90), make's refresh targets do the same and link the iCloud-safe folders first
(E79), a failed run opens an issue (E67), and forks run no schedule."""

import os
import re
import stat
import subprocess
from pathlib import Path

import yaml

ROOT = Path(__file__).resolve().parent.parent
WORKFLOWS = ROOT / ".github" / "workflows"
FAILURE_ISSUE = ROOT / ".github" / "scripts" / "open-failure-issue.sh"


def steps(name: str) -> list[dict]:
    return yaml.safe_load((WORKFLOWS / name).read_text(encoding="utf-8"))["jobs"]["refresh"][
        "steps"
    ]


def index_of(found: list[dict], text: str) -> int:
    return next(i for i, s in enumerate(found) if text in s.get("run", ""))


def test_refresh_fetches_the_sites_model_before_the_gate():
    found = steps("refresh.yml")
    fetch = index_of(found, "npm run fetch-model")
    assert found[fetch].get("working-directory") == "web"
    assert index_of(found, "npm ci") < fetch < index_of(found, "engine eval gate")
    # It reads no database: the owner's URL isn't in its environment.
    assert "env" not in found[fetch]


def make_target(name: str) -> tuple[str, list[str]]:
    """A Makefile target's prerequisites and recipe lines."""
    text = (ROOT / "Makefile").read_text(encoding="utf-8")
    match = re.search(rf"^{re.escape(name)}:([^\n#]*)(?:##[^\n]*)?\n((?:\t[^\n]*\n)+)", text, re.M)
    assert match, name
    return match.group(1), [line.strip() for line in match.group(2).splitlines()]


def test_make_refresh_targets_fetch_the_sites_model_before_the_gate():
    for name in ("refresh", "refresh-remote"):
        _, recipe = make_target(name)
        fetch = next(i for i, line in enumerate(recipe) if "npm run fetch-model" in line)
        gate = next(i for i, line in enumerate(recipe) if "engine eval gate" in line)
        assert fetch < gate, name


def test_refresh_remote_links_the_icloud_safe_folders_first():
    prerequisites, _ = make_target("refresh-remote")
    assert "links" in prerequisites.split()


def test_scheduled_jobs_skip_forks_without_naming_the_account():
    for name in ("refresh.yml", "health.yml"):
        jobs = yaml.safe_load((WORKFLOWS / name).read_text(encoding="utf-8"))["jobs"]
        for job, spec in jobs.items():
            assert re.fullmatch(r"github\.repository_id == \d+", spec["if"]), (name, job)


def test_a_failed_refresh_opens_an_issue():
    last = steps("refresh.yml")[-1]
    assert last["if"] == "failure()"
    assert "open-failure-issue.sh" in last["run"]
    assert "secrets." not in str(last)


def run_failure_issue(
    tmp_path: Path, existing: int, title: str = "Refresh failed"
) -> tuple[str, str]:
    bin_dir = tmp_path / "bin"
    bin_dir.mkdir(exist_ok=True)
    made = tmp_path / "made"
    made.write_text("", encoding="utf-8")
    gh = bin_dir / "gh"
    gh.write_text(
        "#!/bin/bash\n"
        'case "$1 $2" in\n'
        '  "issue list") echo "$STUB_EXISTING" ;;\n'
        '  "issue create") printf "%s\\n" "$@" > "$STUB_MADE"; cat "$6" >> "$STUB_MADE" ;;\n'
        "esac\n",
        encoding="utf-8",
    )
    gh.chmod(gh.stat().st_mode | stat.S_IEXEC)
    env = {
        "PATH": f"{bin_dir}{os.pathsep}{os.environ['PATH']}",
        "STUB_EXISTING": str(existing),
        "STUB_MADE": str(made),
        "GH_REPO": "owner/repo",
        "GITHUB_REPOSITORY_OWNER": "owner",
        "RUN_URL": "https://github.com/owner/repo/actions/runs/1",
        "RUNNER_TEMP": str(tmp_path),
    }
    done = subprocess.run(
        ["bash", "--noprofile", "--norc", "-eo", "pipefail", str(FAILURE_ISSUE), title],
        env=env,
        capture_output=True,
        text=True,
    )
    assert done.returncode == 0, done.stderr
    return done.stdout, made.read_text(encoding="utf-8")


def test_failure_issue_mentions_the_owner_and_links_the_run(tmp_path):
    _, made = run_failure_issue(tmp_path, existing=0)
    assert re.search(r"^Refresh failed \(\d{4}-\d{2}-\d{2}\)$", made, re.M)
    assert "@owner" in made
    assert "https://github.com/owner/repo/actions/runs/1" in made


def test_failure_issue_opens_one_a_day(tmp_path):
    out, made = run_failure_issue(tmp_path, existing=1)
    assert made == ""
    assert "already open" in out


def test_the_release_holds_both_odbl_files():
    release = next(s for s in steps("refresh.yml") if s.get("name") == "Publish it as a release")
    assert "osm-attributes-" in release["run"] and "osm-towns-" in release["run"]
