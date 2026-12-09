"""argparse types that refuse numbers that make no sense (nan, inf, negatives) up front."""

from __future__ import annotations

import argparse
import math
from collections.abc import Callable


def _number(kind: type, ok: Callable[[float], bool], wording: str) -> Callable[[str], float]:
    def parse(text: str):
        try:
            value = kind(text)
        except ValueError:
            raise argparse.ArgumentTypeError(f"{text!r} must be {wording}") from None
        if not ok(value):
            raise argparse.ArgumentTypeError(f"{text!r} must be {wording}")
        return value

    return parse


non_negative = _number(float, lambda v: math.isfinite(v) and v >= 0, "a number >= 0")
positive = _number(float, lambda v: math.isfinite(v) and v > 0, "a number > 0")
count = _number(int, lambda v: v >= 1, "a whole number >= 1")
