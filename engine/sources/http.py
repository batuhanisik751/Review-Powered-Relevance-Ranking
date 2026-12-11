"""Small HTTP helpers shared by the source adapters."""

from __future__ import annotations

import os
import shutil
import time
import urllib.error
import urllib.request
from datetime import UTC, datetime
from email.utils import formatdate, parsedate_to_datetime
from importlib.metadata import version
from pathlib import Path
from typing import Any

# A busy or failing server is asked again: on 2026-12-11 Overture's catalog answered
# GitHub's runner with one 429 and the monthly refresh stopped at its first request.
RETRY_STATUS = frozenset({429, 500, 502, 503, 504})
RETRY_WAITS = (5, 20, 60)  # seconds before the 2nd, 3rd and 4th tries
MAX_RETRY_AFTER = 120  # seconds; a longer Retry-After is waited this long


def urlopen_retrying(request: urllib.request.Request, *, timeout: float) -> Any:
    """urllib.request.urlopen, tried again after a 429 or 5xx answer or a failed
    connection: up to len(RETRY_WAITS) more times, waiting the server's Retry-After
    (capped at MAX_RETRY_AFTER) or else the next of RETRY_WAITS. Any other answer,
    such as 304 or 404, is raised at once, as is the last failure."""
    for wait in (*RETRY_WAITS, None):
        try:
            return urllib.request.urlopen(request, timeout=timeout)
        except urllib.error.HTTPError as exc:
            if exc.code not in RETRY_STATUS or wait is None:
                raise
            asked = _retry_after(exc.headers.get("Retry-After"))
            exc.close()
            time.sleep(wait if asked is None else min(asked, MAX_RETRY_AFTER))
        except (urllib.error.URLError, TimeoutError, ConnectionError):
            if wait is None:
                raise
            time.sleep(wait)
    raise AssertionError("unreachable")  # pragma: no cover


def _retry_after(value: str | None) -> float | None:
    """A Retry-After header's wait in seconds (it may be seconds or an HTTP date)."""
    if not value:
        return None
    value = value.strip()
    if value.isdigit():
        return float(value)
    try:
        when = parsedate_to_datetime(value)
    except (TypeError, ValueError):
        return None
    return max(0.0, (when - datetime.now(UTC)).total_seconds())


def user_agent() -> str:
    """'rprr-engine/<version> (<contact>)', the format Wikimedia's policy asks for."""
    contact = os.environ.get("WIKIMEDIA_CONTACT", "").strip()
    base = f"rprr-engine/{version('rprr-engine')}"
    return f"{base} ({contact})" if contact else base


def download(url: str, dest: Path) -> datetime:
    """Download url to dest, unless the server says the local copy is current.

    Sends If-Modified-Since with the local copy's time, so an unchanged file is
    not fetched again. Writes to dest.part first, so an interrupted download never
    looks complete. Returns the server's Last-Modified time (also set as the mtime).
    """
    headers = {"User-Agent": user_agent()}
    if dest.exists():
        headers["If-Modified-Since"] = formatdate(dest.stat().st_mtime, usegmt=True)
    dest.parent.mkdir(parents=True, exist_ok=True)
    partial = dest.with_name(dest.name + ".part")
    request = urllib.request.Request(url, headers=headers)
    try:
        with urlopen_retrying(request, timeout=60) as response, partial.open("wb") as out:
            shutil.copyfileobj(response, out, length=1024 * 1024)
            modified = response.headers.get("Last-Modified")
    except urllib.error.HTTPError as exc:
        if exc.code == 304:
            return datetime.fromtimestamp(dest.stat().st_mtime, UTC)
        raise
    stamp = parsedate_to_datetime(modified) if modified else datetime.now(UTC)
    partial.replace(dest)
    os.utime(dest, (stamp.timestamp(), stamp.timestamp()))
    return stamp
