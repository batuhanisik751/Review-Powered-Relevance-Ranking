"""`engine eval label`: a resumable terminal labeler.

Cards show the query and the place only, never which system found it or at what
rank. Keys: 0-3 grade (saved at once), s skip, b back, q quit (Ctrl-C too).
"""

from __future__ import annotations

import hashlib
import os
import sys
from collections.abc import Callable
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path

from engine.eval.places import PlaceCard
from engine.eval.qrels import append_label
from engine.eval.queries import Query
from engine.gazetteer import km_between

GRADE_KEYS = {"0": 0, "1": 1, "2": 2, "3": 3}
HELP = "0 not relevant · 1 marginal · 2 relevant · 3 ideal · s skip · b back · q quit"


@dataclass
class SessionStats:
    graded: int = 0
    skipped: int = 0
    stopped: bool = False  # quit before the end


def order_items(items: list[tuple[str, str]], queries: list[Query]) -> list[tuple[str, str]]:
    """Dev queries first (the refresh gate reads only dev labels), then test; within a
    split, query file order, then a hash of (query, key): no trace of system or rank."""
    position = {q.id: i for i, q in enumerate(queries)}
    split = {q.id: q.split for q in queries}
    return sorted(
        set(items),
        key=lambda item: (
            split.get(item[0]) != "dev",
            position.get(item[0], len(position)),
            item[0],
            hashlib.sha256(f"{item[0]}\t{item[1]}".encode()).hexdigest(),
        ),
    )


def render_card(query: Query, card: PlaceCard, progress: str) -> str:
    where = (
        f"near {query.user_location[0]}, {query.user_location[1]}"
        if query.user_location
        else f"in {query.city}"
    )
    lines = [
        progress,
        "",
        f'  Query: "{query.text}"  ({", ".join(query.intents)}; {where})',
        "",
        f"  {card.name}",
        f"  {', '.join(card.categories) or 'no category'}"
        + (f" · {card.address}" if card.address else ""),
    ]
    if query.user_location:
        km = km_between(*query.user_location, card.lat, card.lon)
        lines.append(f"  {km:.1f} km from the query's location")
    if card.attributes:
        lines.append(f"  attributes: {', '.join(a.replace('_', ' ') for a in card.attributes)}")
    if card.snippet:
        lines.append(f'  "{card.snippet}"')
    lines += [f"  map: {card.osm_url}", "", f"  {HELP}"]
    return "\n".join(lines)


def _progress(items: list[tuple[str, str]], queries: list[Query], i: int) -> str:
    query_order = list(dict.fromkeys(q for q, _ in items))
    query_id = items[i][0]
    in_query = [k for q, k in items if q == query_id]
    m = sum(1 for q, _ in items[: i + 1] if q == query_id)
    dev = {q.id for q in queries if q.split == "dev"}
    dev_left = sum(1 for q, _ in items[i:] if q in dev)
    dev_note = (
        f"{dev_left} dev place{'' if dev_left == 1 else 's'} left"
        if dev_left
        else "dev places done"
    )
    return (
        f"query {query_order.index(query_id) + 1} of {len(query_order)} · "
        f"place {m} of {len(in_query)} · {dev_note} · {len(items) - i} left in this session"
    )


def run_session(
    items: list[tuple[str, str]],
    queries: list[Query],
    cards: dict[tuple[str, str], PlaceCard],
    read_key: Callable[[], str],
    show: Callable[[str], None],
    qrels_path: Path,
    now: datetime | None = None,
) -> SessionStats:
    by_id = {q.id: q for q in queries}
    stats = SessionStats()
    labeled: set[int] = set()  # a place graded again after going back counts once
    i = 0
    while i < len(items):
        query_id, key = items[i]
        show(render_card(by_id[query_id], cards[(query_id, key)], _progress(items, queries, i)))
        try:
            pressed = read_key()
        except (KeyboardInterrupt, EOFError):
            stats.stopped = True
            break
        if pressed in GRADE_KEYS:
            append_label(qrels_path, query_id, key, GRADE_KEYS[pressed], now=now)
            labeled.add(i)
            stats.graded = len(labeled)
            i += 1
        elif pressed == "s":
            stats.skipped += 1
            i += 1
        elif pressed == "b":
            i = max(0, i - 1)
        elif pressed == "q":
            stats.stopped = True
            break
    return stats


def decode_key(raw: bytes) -> str:
    """One key press from one raw read. A function, arrow or Delete key arrives as a
    multi-byte escape sequence in a single read; it (and a paste) is ignored whole, so
    no byte of it can count as a grade."""
    if len(raw) != 1 or raw == b"\x1b":
        return ""
    return raw.decode("ascii", errors="ignore")


def terminal_key_reader() -> Callable[[], str]:
    """One key at a time on a terminal (no Enter needed); one whole line at a time
    otherwise, so a piped "10" is not read as the grade 1."""
    if not sys.stdin.isatty():

        def read_line() -> str:
            line = sys.stdin.readline()
            if not line:
                raise EOFError
            return line.strip()

        return read_line

    import termios
    import tty

    def read_key() -> str:
        fd = sys.stdin.fileno()
        old = termios.tcgetattr(fd)
        try:
            tty.setcbreak(fd)
            raw = os.read(fd, 32)
            if not raw:
                raise EOFError
            return decode_key(raw)
        finally:
            termios.tcsetattr(fd, termios.TCSADRAIN, old)

    return read_key


def terminal_show(text: str) -> None:
    if sys.stdout.isatty():
        sys.stdout.write("\033[2J\033[H")  # clear the screen, cursor home
    print(text, flush=True)
