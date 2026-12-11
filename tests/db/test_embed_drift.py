"""How far one text's embedding moved between two index versions: the refresh builds on
GitHub's machines, so its vectors must match the Mac's up to float noise (Task 7)."""

import pytest

from engine.cli import main
from engine.db import connect, migrate
from engine.index.build import build_index
from engine.inspect import embed_drift
from tests.db.test_build import BOSTON, DIM, FakeEmbedder, sample_places


@pytest.fixture
def conn(fresh_db_url):
    with connect(fresh_db_url, autocommit=True) as conn:
        migrate(conn)
        yield conn


def two_versions(conn):
    a = build_index(conn, BOSTON, sample_places(), FakeEmbedder()).version_id
    b = build_index(conn, BOSTON, sample_places(), FakeEmbedder()).version_id
    return a, b


def vector(*head):
    return str([*head, *([0.0] * (DIM - len(head)))])


def test_identical_embeddings_have_zero_drift(conn):
    a, b = two_versions(conn)
    report = embed_drift(conn, a, b)
    texts = conn.execute(
        "select count(distinct text) from chunk where index_version = %s", (a,)
    ).fetchone()[0]
    assert report.pairs == texts > 0
    assert report.max_cos_distance == pytest.approx(0.0, abs=1e-9)


def test_drift_reports_the_largest_cosine_distance(conn):
    a, b = two_versions(conn)
    text = conn.execute(
        "select text from chunk where index_version = %s order by id limit 1", (a,)
    ).fetchone()[0]
    update = "update chunk set embedding = %s::vector where index_version = %s and text = %s"
    conn.execute(update, (vector(1.0), a, text))
    conn.execute(update, (vector(0.6, 0.8), b, text))  # cosine distance 1 - 0.6
    assert embed_drift(conn, a, b).max_cos_distance == pytest.approx(0.4, abs=1e-6)


def test_drift_needs_shared_texts(conn):
    a = build_index(conn, BOSTON, sample_places(), FakeEmbedder()).version_id
    with pytest.raises(ValueError, match="share no chunk text"):
        embed_drift(conn, a, a + 1)


def test_cli_reports_the_drift(conn, fresh_db_url, monkeypatch, capsys):
    a, b = two_versions(conn)
    texts = embed_drift(conn, a, b).pairs
    monkeypatch.setenv("DATABASE_URL", fresh_db_url)
    assert main(["inspect", "embed-drift", "--a", str(a), "--b", str(b)]) == 0
    assert capsys.readouterr().out.strip() == (
        f"versions {a} and {b}: {texts} chunk texts in both, largest cosine distance 0.0e+00"
    )


def test_cli_without_shared_texts_says_so(conn, fresh_db_url, monkeypatch, capsys):
    a = build_index(conn, BOSTON, sample_places(), FakeEmbedder()).version_id
    monkeypatch.setenv("DATABASE_URL", fresh_db_url)
    assert main(["inspect", "embed-drift", "--a", str(a), "--b", str(a + 1)]) == 1
    assert "share no chunk text" in capsys.readouterr().err
