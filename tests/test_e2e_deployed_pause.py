"""`make e2e-deployed` pauses the site's rate-limit rule around a run (docs/PLAN.md 9.0): the
deployed suite would trip it, so the owner is asked to pause it first and to turn it back on
after, whether or not the suite passed (docs/RUNBOOK.md "The firewall rule")."""

import os
import shutil
import stat
import subprocess
from pathlib import Path

REPO = Path(__file__).resolve().parents[1]
PAUSE = "Pause the rate-limit rule (Vercel → bostonbites → Firewall) and press Enter"
RESUME = "Turn the rule back on now"


def _exe(path: Path, body: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(body)
    path.chmod(path.stat().st_mode | stat.S_IXUSR)


def run_target(tmp_path: Path, npm_exit: int) -> subprocess.CompletedProcess[str]:
    """The real Makefile in a scratch tree, with npm a stub that prints and exits npm_exit."""
    shutil.copy(REPO / "Makefile", tmp_path / "Makefile")
    _exe(tmp_path / "scripts" / "local_storage.sh", "#!/bin/sh\nexit 0\n")
    (tmp_path / "web").mkdir()
    (tmp_path / "web" / "package-lock.json").write_text("{}")
    stamp = tmp_path / "web" / "node_modules" / ".package-lock.json"
    stamp.parent.mkdir()
    stamp.write_text("{}")
    os.utime(stamp, (os.path.getmtime(stamp) + 60,) * 2)  # newer than package-lock.json
    (tmp_path / ".env.deploy").write_text("")
    _exe(tmp_path / "bin" / "npm", f'#!/bin/sh\necho "npm $*"\nexit {npm_exit}\n')
    env = {**os.environ, "PATH": f"{tmp_path / 'bin'}:{os.environ['PATH']}"}
    return subprocess.run(
        ["make", "--no-print-directory", "e2e-deployed", "E2E_BASE_URL=https://example.test"],
        cwd=tmp_path,
        env=env,
        input="\n\n",
        capture_output=True,
        text=True,
        timeout=60,
    )


def test_the_owner_pauses_the_rule_before_the_run_and_resumes_it_after(tmp_path):
    res = run_target(tmp_path, npm_exit=0)
    assert res.returncode == 0, res.stderr
    out = res.stdout
    assert PAUSE in out and "npm run e2e" in out and RESUME in out, out
    assert out.index(PAUSE) < out.index("npm run e2e") < out.index(RESUME), out


def test_a_failed_run_still_asks_to_resume_the_rule_and_fails(tmp_path):
    res = run_target(tmp_path, npm_exit=1)
    assert res.returncode != 0
    assert res.stdout.index("npm run e2e") < res.stdout.index(RESUME), res.stdout
