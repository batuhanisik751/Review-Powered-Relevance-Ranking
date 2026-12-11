"""Every action a workflow uses is pinned to a full commit, with its version beside it
(checklist E71): a tag like @v7 can be moved to other code by the action's owner."""

import re
from pathlib import Path

WORKFLOWS = Path(__file__).resolve().parent.parent / ".github" / "workflows"
USES = re.compile(r"^\s*(?:-\s*)?uses:\s*(\S+)(.*)$")
PINNED = re.compile(r"^[\w.-]+/[\w.-]+(?:/[\w./-]+)?@[0-9a-f]{40}$")
VERSION = re.compile(r"^\s*#\s*v\d+\.\d+\.\d+\s*$")


def action_refs() -> list[tuple[str, int, str, str]]:
    """(file, line number, action@ref, the rest of the line) for each remote action."""
    found = []
    for workflow in sorted(WORKFLOWS.glob("*.yml")):
        for number, line in enumerate(workflow.read_text(encoding="utf-8").splitlines(), 1):
            match = USES.match(line)
            if match and not match.group(1).startswith(("./", "docker://")):
                found.append((workflow.name, number, match.group(1), match.group(2)))
    return found


def test_workflows_use_actions():
    assert len(action_refs()) > 0


def test_every_action_is_pinned_to_a_commit_with_its_version():
    loose = [
        f"{name}:{number}: {ref}{rest}"
        for name, number, ref, rest in action_refs()
        if not (PINNED.match(ref) and VERSION.match(rest))
    ]
    assert loose == []


def test_each_action_is_pinned_to_one_commit_everywhere():
    pins: dict[str, set[str]] = {}
    for _, _, ref, rest in action_refs():
        action, _, commit = ref.partition("@")
        pins.setdefault(action, set()).add(f"{commit}{rest.strip()}")
    assert {action: refs for action, refs in pins.items() if len(refs) > 1} == {}
