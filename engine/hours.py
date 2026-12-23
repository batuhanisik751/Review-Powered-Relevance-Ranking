"""OpenStreetMap's opening_hours texts as a week of open minutes (decision F.35).

Only the simple form is read: weekdays, times, off, 24/7. Anything else (a comment, a month,
an end left open) makes the whole text unknown, never a guess. The rules are the format's own,
https://wiki.openstreetmap.org/wiki/Key:opening_hours/specification (read 2026-12-22): a rule
after ";" replaces the days it names, one after "," adds to them, a day no rule names is
closed, and a rule without weekdays is for every day. Where the letter and what people plainly
mean part, it isn't followed: a night that runs past midnight keeps its last hours when a later
rule names the next day; and unknown are a day whose hours a later rule replaces with others
that don't overlap them (a lunch and a dinner split by ";"), a night that ends past 4 in the
morning (each one in the data looks like an end missing its PM), and days off with no hours for
the others.
"""

from __future__ import annotations

import re

DAY = 24 * 60
WEEK = 7 * DAY  # minutes, from Monday 00:00
LATEST = DAY + 4 * 60  # the latest end of a night that is believed
MAX_CHARS = 255  # an OpenStreetMap value's limit

DAYS = ("Mo", "Tu", "We", "Th", "Fr", "Sa", "Su")
_DAY = "(?:Mo|Tu|We|Th|Fr|Sa|Su|PH)"
_SPAN = rf"{_DAY}(?:\s*-\s*{_DAY})?"
_TIME = r"\d{1,2}:\d{2}"
_RANGE = rf"{_TIME}\s*-\s*{_TIME}\+?"
_RULE = re.compile(
    rf"\s*(?:(?P<days>{_SPAN}(?:\s*,\s*{_SPAN})*)\s*:?\s*)?"
    rf"(?:(?P<always>24/7)|(?P<closed>off|closed)|(?P<times>{_RANGE}(?:\s*,\s*{_RANGE})*))"
    r"\s*(?P<next>[;,]|$)"
)

Ranges = list[tuple[int, int]]


def _weekdays(text: str | None) -> set[int] | None:
    """The days a rule is for, 0 for Monday; none for one about public holidays only, which
    the site speaks of itself. None for a range that starts or ends with a holiday."""
    if text is None:
        return set(range(7))
    days: set[int] = set()
    for span in text.split(","):
        first, _, last = (part.strip() for part in span.partition("-"))
        if first == "PH" and not last:
            continue
        if "PH" in (first, last):
            return None
        start, end = DAYS.index(first), DAYS.index(last or first)
        days.update((start + i) % 7 for i in range((end - start) % 7 + 1))
    return days


def _minutes(clock: str) -> int | None:
    hour, minute = (int(part) for part in clock.split(":"))
    return hour * 60 + minute if minute < 60 else None


def _times(text: str) -> Ranges | None:
    """A rule's ranges, in minutes of its day; an end past midnight is over 1,440."""
    ranges = []
    for part in text.split(","):
        start, end = (_minutes(clock) for clock in part.strip().rstrip("+").split("-"))
        if start is None or end is None or start >= DAY or start == end:
            return None
        if end < start:
            end += DAY
        if end > LATEST or end - start > DAY:
            return None
        ranges.append((start, end))
    return ranges


def _apart(new: Ranges, old: Ranges) -> bool:
    """Whether both have hours and none of them overlap."""
    return bool(new and old) and not any(a < d and c < b for a, b in new for c, d in old)


def _merged(ranges: Ranges) -> Ranges:
    out: Ranges = []
    for start, end in sorted(ranges):
        if out and start <= out[-1][1]:
            out[-1] = (out[-1][0], max(out[-1][1], end))
        else:
            out.append((start, end))
    return out


def open_minutes(text: str) -> Ranges | None:
    """When a place is open, as [start, end) minutes of the week from Monday 00:00, sorted and
    apart; none of them for a place that never is. None when any of the text isn't understood."""
    if len(text) > MAX_CHARS:
        return None
    text = text.strip().rstrip(";")
    week: list[Ranges] = [[] for _ in DAYS]
    named: set[int] = set()
    at, adding = 0, False
    while True:
        rule = _RULE.match(text, at)
        if rule is None:
            return None
        days = _weekdays(rule["days"])
        times = [(0, DAY)] if rule["always"] else [] if rule["closed"] else _times(rule["times"])
        if days is None or times is None:
            return None
        for day in days:
            if not adding and _apart(times, week[day]):
                return None
            week[day] = week[day] + times if adding and not rule["closed"] else times
        named |= days
        if not rule["next"]:
            break
        at, adding = rule.end(), rule["next"] == ","
    if not any(week) and len(named) < len(DAYS):
        return None
    ranges = []
    for day, times in enumerate(week):
        for start, end in times:
            start, end = day * DAY + start, day * DAY + end
            ranges.append((start, min(end, WEEK)))
            if end > WEEK:  # Sunday night into Monday morning
                ranges.append((0, end - WEEK))
    return _merged(ranges)
