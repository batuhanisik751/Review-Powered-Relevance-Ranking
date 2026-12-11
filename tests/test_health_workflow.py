"""The Health workflow (decision 8.9, Phase 9): every 2 hours, so a spent budget or a flood
is seen within 2 hours, and still one cost-audit issue a month however often it runs."""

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


def test_health_check_runs_every_two_hours_off_the_hour():
    # PyYAML reads the "on" key as True (YAML 1.1).
    schedules = workflow()[True]["schedule"]
    assert len(schedules) == 1
    minute, hour, day, month, weekday = schedules[0]["cron"].split()
    assert expand(hour, 24) == [0, 2, 4, 6, 8, 10, 12, 14, 16, 18, 20, 22]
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


def test_twelve_runs_on_one_day_open_one_audit_issue(tmp_path):
    assert opened_after_runs(tmp_path, "02", 12) == 1


def test_no_audit_issue_after_the_third_day(tmp_path):
    assert opened_after_runs(tmp_path, "04", 12) == 0
