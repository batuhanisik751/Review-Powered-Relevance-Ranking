"""Reading the YAML files people write for the eval (queries, experiments, tune files).

Every way such a file can't be read becomes one clear line, not a traceback, and a key
written twice in one mapping is refused rather than letting the last one win.
"""

from __future__ import annotations

from pathlib import Path

import yaml
from yaml.constructor import ConstructorError


class _UniqueKeyLoader(yaml.SafeLoader):
    def construct_mapping(self, node, deep=False):
        seen = set()
        for key_node, _ in node.value:
            key = self.construct_object(key_node, deep=True)
            try:
                duplicate = key in seen
            except TypeError:  # an unhashable key; SafeLoader reports it below
                break
            if duplicate:
                raise ConstructorError(
                    "while constructing a mapping",
                    node.start_mark,
                    f"found duplicate key {key!r}",
                    key_node.start_mark,
                )
            seen.add(key)
        return super().construct_mapping(node, deep)


def read_yaml(path: Path, error: type[Exception]):
    """The parsed file; `error` with a one-line reason when it can't be read."""
    path = Path(path)
    try:
        text = path.read_text(encoding="utf-8-sig")  # a BOM is fine
    except FileNotFoundError:
        raise error(f"{path} does not exist") from None
    except IsADirectoryError:
        raise error(f"{path} is a folder, not a file") from None
    except PermissionError:
        raise error(f"{path} can't be read (permission denied)") from None
    except UnicodeDecodeError:
        raise error(f"{path} is not UTF-8 text; save it as UTF-8") from None
    try:
        return yaml.load(text, Loader=_UniqueKeyLoader)  # noqa: S506 (a SafeLoader)
    except yaml.YAMLError as exc:
        reason = " ".join(str(exc).split())
        raise error(f"{path} is not valid YAML: {reason}") from None
    except RecursionError:
        raise error(f"{path} is nested too deeply to read") from None
