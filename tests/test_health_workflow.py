"""The Health workflow (decision 8.9, Phase 9): every hour, so a spent budget or a flood is
seen within hours, still one cost-audit issue a month however often it runs, an issue when
the check fails, and the scheduled workflows kept enabled."""

import os
import stat
import subprocess
from pathlib import Path

import yaml

HEALTH = Path(__file__).resolve().parent.parent / ".github" / "workflows" / "health.yml"


def workflow() -> dict:
    return yaml.safe_load(HEALTH.read_text(encoding="utf-8"))


def expand(field: str, top: int) -> list[int]:
    """The values one cron field allows: *, */n, a number or a list of numbers."""
    if field == "*":
        return list(range(top))
    if field.startswith("*/"):
        return list(range(0, top, int(field[2:])))
    return sorted(int(v) for v in field.split(","))


def test_health_check_runs_every_hour_off_the_hour():
    # Every hour (E91): GitHub drops many scheduled runs (5 of about 36 ran, 12-15 Dec), so
    # asking twice as often makes a run within a few hours likelier.
    # PyYAML reads the "on" key as True (YAML 1.1).
    schedules = workflow()[True]["schedule"]
    assert len(schedules) == 1
    minute, hour, day, month, weekday = schedules[0]["cron"].split()
    assert expand(hour, 24) == list(range(24))
    # GitHub delays scheduled runs at the start of the hour.
    assert expand(minute, 60) != [0] and len(expand(minute, 60)) == 1
    assert (day, month, weekday) == ("*", "*", "*")


def audit_script() -> str:
    steps = workflow()["jobs"]["audit-reminder"]["steps"]
    return next(s["run"] for s in steps if s.get("name") == "Open this month's cost-audit issue")


def stub(folder: Path, name: str, body: str) -> None:
    path = folder / name
    path.write_text("#!/bin/bash\n" + body, encoding="utf-8")
    path.chmod(path.stat().st_mode | stat.S_IEXEC)


def opened_after_runs(tmp_path: Path, day: str, runs: int) -> int:
    """Runs the step's script `runs` times on one day of a month with no audit issue yet,
    against a fake gh that counts the issues it opens; returns how many it opened."""
    bin_dir = tmp_path / "bin"
    bin_dir.mkdir()
    count = tmp_path / "opened"
    count.write_text("0", encoding="utf-8")
    stub(
        bin_dir,
        "gh",
        'case "$1 $2" in\n'
        '  "issue list") cat "$STUB_COUNT" ;;\n'
        '  "issue create") echo $(( $(cat "$STUB_COUNT") + 1 )) > "$STUB_COUNT" ;;\n'
        "esac\n",
    )
    stub(bin_dir, "date", 'case "$*" in *%Y-%m*) echo 2027-01 ;; *%d*) echo "$STUB_DAY" ;; esac\n')
    script = tmp_path / "step.sh"
    script.write_text(audit_script(), encoding="utf-8")
    env = {
        "PATH": f"{bin_dir}{os.pathsep}{os.environ['PATH']}",
        "STUB_COUNT": str(count),
        "STUB_DAY": day,
        "ASKED": "false",
        "GH_REPO": "owner/repo",
        "RUNNER_TEMP": str(tmp_path),
    }
    for _ in range(runs):
        # How GitHub runs a bash step on ubuntu-latest.
        done = subprocess.run(
            ["bash", "--noprofile", "--norc", "-eo", "pipefail", str(script)],
            env=env,
            capture_output=True,
            text=True,
        )
        assert done.returncode == 0, done.stderr
    return int(count.read_text(encoding="utf-8"))


def test_a_day_of_runs_opens_one_audit_issue(tmp_path):
    assert opened_after_runs(tmp_path, "02", 24) == 1


def test_no_audit_issue_after_the_third_day(tmp_path):
    assert opened_after_runs(tmp_path, "04", 24) == 0


def step_script(job: str, name: str) -> str:
    steps = workflow()["jobs"][job]["steps"]
    return next(s["run"] for s in steps if s.get("name") == name)


def keepalive_calls(tmp_path: Path, states: dict[str, str]) -> list[str]:
    """Runs the keepalive step against a fake gh whose workflows are in `states`; returns
    the API calls it made that change something (PUT)."""
    bin_dir = tmp_path / "bin"
    bin_dir.mkdir()
    calls = tmp_path / "calls"
    calls.write_text("", encoding="utf-8")
    cases = "".join(f'    *"/workflows/{wf}") echo {state} ;;\n' for wf, state in states.items())
    stub(
        bin_dir,
        "gh",
        'if [ "$2" = "-X" ]; then echo "$*" >> "$STUB_CALLS"; exit 0; fi\n'
        f'case "$2" in\n{cases}esac\n',
    )
    script = tmp_path / "step.sh"
    script.write_text(
        step_script("keepalive", "Keep the scheduled workflows enabled"), encoding="utf-8"
    )
    env = {
        "PATH": f"{bin_dir}{os.pathsep}{os.environ['PATH']}",
        "STUB_CALLS": str(calls),
        "GH_REPO": "owner/repo",
    }
    done = subprocess.run(
        ["bash", "--noprofile", "--norc", "-eo", "pipefail", str(script)],
        env=env,
        capture_output=True,
        text=True,
    )
    assert done.returncode == 0, done.stderr
    return calls.read_text(encoding="utf-8").split("\n")[:-1]


def test_keepalive_enables_both_scheduled_workflows(tmp_path):
    # E64: GitHub turns off a public repo's schedules after 60 days with no activity.
    calls = keepalive_calls(
        tmp_path, {"health.yml": "active", "refresh.yml": "disabled_inactivity"}
    )
    assert calls == [
        "api -X PUT repos/owner/repo/actions/workflows/health.yml/enable",
        "api -X PUT repos/owner/repo/actions/workflows/refresh.yml/enable",
    ]


def test_keepalive_leaves_a_workflow_the_owner_turned_off(tmp_path):
    calls = keepalive_calls(tmp_path, {"health.yml": "active", "refresh.yml": "disabled_manually"})
    assert calls == ["api -X PUT repos/owner/repo/actions/workflows/health.yml/enable"]


def test_keepalive_may_only_change_workflows():
    assert workflow()["jobs"]["keepalive"]["permissions"] == {"actions": "write"}


def test_a_failed_check_opens_an_issue():
    steps = workflow()["jobs"]["check"]["steps"]
    last = steps[-1]
    assert last["if"] == "failure()"
    assert "open-failure-issue.sh" in last["run"]
    assert workflow()["jobs"]["check"]["permissions"] == {"contents": "read", "issues": "write"}
    # The bypass secret stays on the step that checks the site.
    assert "secrets." not in str(last)
