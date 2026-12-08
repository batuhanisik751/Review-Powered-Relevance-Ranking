import functools
import http.server
import os
import threading
from datetime import UTC, datetime

import pytest

from engine.sources import http as source_http


@pytest.fixture
def server(tmp_path):
    root = tmp_path / "served"
    root.mkdir()
    handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=str(root))
    httpd = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler)
    handler.log_message = lambda *args: None
    thread = threading.Thread(target=httpd.serve_forever, daemon=True)
    thread.start()
    yield root, f"http://127.0.0.1:{httpd.server_port}"
    httpd.shutdown()
    httpd.server_close()


def test_download_keeps_server_date_and_skips_unchanged_file(server, tmp_path):
    root, base = server
    served = root / "extract.pbf"
    served.write_bytes(b"first")
    when = datetime(2026, 12, 1, 6, 30, tzinfo=UTC).timestamp()
    os.utime(served, (when, when))
    dest = tmp_path / "cache" / "extract.pbf"

    stamp = source_http.download(f"{base}/extract.pbf", dest)

    assert dest.read_bytes() == b"first"
    assert stamp == datetime(2026, 12, 1, 6, 30, tzinfo=UTC)
    assert dest.stat().st_mtime == when
    assert not dest.with_name("extract.pbf.part").exists()

    # Unchanged on the server: answered 304, the local copy is left alone.
    dest.write_bytes(b"local")
    os.utime(dest, (when, when))
    assert source_http.download(f"{base}/extract.pbf", dest) == stamp
    assert dest.read_bytes() == b"local"

    # Newer on the server: fetched again.
    served.write_bytes(b"second")
    os.utime(served, (when + 86400, when + 86400))
    assert source_http.download(f"{base}/extract.pbf", dest).timestamp() == when + 86400
    assert dest.read_bytes() == b"second"


def test_download_raises_on_missing_file(server, tmp_path):
    _, base = server
    dest = tmp_path / "missing.pbf"
    with pytest.raises(source_http.urllib.error.HTTPError):
        source_http.download(f"{base}/missing.pbf", dest)
    assert not dest.exists()


def test_user_agent_carries_contact(monkeypatch):
    monkeypatch.setenv("WIKIMEDIA_CONTACT", "https://example.org/project")
    assert source_http.user_agent().endswith("(https://example.org/project)")
    assert source_http.user_agent().startswith("rprr-engine/")
    monkeypatch.delenv("WIKIMEDIA_CONTACT")
    assert "(" not in source_http.user_agent()
