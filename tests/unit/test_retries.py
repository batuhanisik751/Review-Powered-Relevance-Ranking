"""The sources try again when a server is busy, so one bad moment doesn't fail a refresh.

On 2026-12-11 Overture's catalog (behind Cloudflare) answered GitHub's runner with a single
429, and the monthly refresh stopped at its first request.
"""

import http.server
import json
import threading
import time
import urllib.error
import urllib.request

import pytest

from engine.sources import http as source_http
from engine.sources import overture, wikivoyage


class Script:
    """A local server that answers each request with the next scripted (status, headers, body)."""

    def __init__(self, answers):
        self.answers = list(answers)
        self.seen = []  # each request's headers
        script = self

        class Handler(http.server.BaseHTTPRequestHandler):
            def do_GET(self):
                script.seen.append(dict(self.headers))
                status, headers, body = script.answers.pop(0) if script.answers else (500, {}, b"")
                self.send_response(status)
                for name, value in headers.items():
                    self.send_header(name, value)
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

            def log_message(self, *args):
                pass

        self.httpd = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.url = f"http://127.0.0.1:{self.httpd.server_port}/"
        threading.Thread(target=self.httpd.serve_forever, daemon=True).start()

    def close(self):
        self.httpd.shutdown()
        self.httpd.server_close()


@pytest.fixture
def script():
    servers = []

    def make(*answers):
        servers.append(Script(answers))
        return servers[-1]

    yield make
    for server in servers:
        server.close()


@pytest.fixture
def waits(monkeypatch):
    """The waits the retries asked for, without waiting."""
    slept = []
    monkeypatch.setattr(time, "sleep", slept.append)
    return slept


BUSY = (429, {}, b"busy")
OK = (200, {}, b"fine")


def test_a_busy_server_is_asked_again_after_its_retry_after(script, waits):
    server = script((429, {"Retry-After": "2"}, b""), (429, {"Retry-After": "2"}, b""), OK)
    with source_http.urlopen_retrying(urllib.request.Request(server.url), timeout=5) as response:
        assert response.read() == b"fine"
    assert waits == [2, 2]
    assert len(server.seen) == 3


def test_a_failing_server_without_retry_after_gets_the_default_waits(script, waits):
    server = script((503, {}, b""), (502, {}, b""), OK)
    with source_http.urlopen_retrying(urllib.request.Request(server.url), timeout=5) as response:
        assert response.read() == b"fine"
    assert waits == [5, 20]


def test_it_gives_up_after_the_last_wait(script, waits):
    server = script(BUSY, BUSY, BUSY, BUSY, OK)
    with pytest.raises(urllib.error.HTTPError) as caught:
        source_http.urlopen_retrying(urllib.request.Request(server.url), timeout=5)
    assert caught.value.code == 429
    assert waits == [5, 20, 60]
    assert len(server.seen) == 4


def test_a_long_retry_after_is_capped(script, waits):
    server = script((429, {"Retry-After": "3600"}, b""), OK)
    source_http.urlopen_retrying(urllib.request.Request(server.url), timeout=5).close()
    assert waits == [120]


@pytest.mark.parametrize("status", [304, 400, 403, 404])
def test_other_answers_are_not_retried(script, waits, status):
    server = script((status, {}, b""), OK)
    with pytest.raises(urllib.error.HTTPError) as caught:
        source_http.urlopen_retrying(urllib.request.Request(server.url), timeout=5)
    assert caught.value.code == status
    assert waits == []
    assert len(server.seen) == 1


def test_a_refused_connection_is_retried(waits):
    # Nothing listens on port 1.
    with pytest.raises(urllib.error.URLError):
        source_http.urlopen_retrying(urllib.request.Request("http://127.0.0.1:1/"), timeout=5)
    assert waits == [5, 20, 60]


def test_overtures_catalog_is_retried_and_names_the_project(script, waits, monkeypatch):
    server = script(BUSY, (200, {}, json.dumps({"latest": "2026-12-16.0"}).encode()))
    monkeypatch.setattr(overture, "STAC_CATALOG", server.url)
    assert overture.latest_release() == "2026-12-16.0"
    assert waits == [5]
    assert all(seen["User-Agent"].startswith("rprr-engine/") for seen in server.seen)


def test_a_download_is_retried(script, waits, tmp_path):
    modified = {"Last-Modified": "Tue, 01 Dec 2026 06:30:00 GMT"}
    server = script((503, {}, b""), (200, modified, b"extract"))
    dest = tmp_path / "extract.pbf"
    source_http.download(server.url, dest)
    assert dest.read_bytes() == b"extract"
    assert waits == [5]


def test_a_wikivoyage_request_is_retried(script, waits, monkeypatch):
    server = script(BUSY, (200, {}, json.dumps({"query": {"pages": []}}).encode()))
    monkeypatch.setattr(wikivoyage, "API", server.url)
    assert wikivoyage._api({"action": "query"}) == {"query": {"pages": []}}
    assert waits == [5]
