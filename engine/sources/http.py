"""Small HTTP helpers shared by the source adapters."""

from __future__ import annotations

import os
import shutil
import urllib.error
import urllib.request
from datetime import UTC, datetime
from email.utils import formatdate, parsedate_to_datetime
from importlib.metadata import version
from pathlib import Path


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
        with urllib.request.urlopen(request, timeout=60) as response, partial.open("wb") as out:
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
