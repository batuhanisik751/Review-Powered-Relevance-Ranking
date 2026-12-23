"""Load tests/fixtures/search_seed.json into a test database, for the web search tests
(or another seed file of the same shape, such as the end-to-end suite's e2e_seed.json).

Goes through the real merge and build_index, so the seeded rows look exactly like a
real build's. Refuses any database whose name doesn't end in _test.
"""

import json
from datetime import date
from pathlib import Path

from psycopg import Connection

from engine.config import REPO_ROOT, ConfigError
from engine.index.build import BuildReport, build_index
from engine.ingest.merge import merge
from engine.sources.base import City, RawPlace, RawText

SEED = REPO_ROOT / "tests" / "fixtures" / "search_seed.json"
SEED_DATE = date(2026, 12, 8)
PLACE_FIELDS = ("source_id", "source_place_id", "name", "lat", "lon", "categories", "address")


def load_seed(path: Path = SEED) -> tuple[list[RawPlace], list[RawText]]:
    data = json.loads(path.read_text())
    places = [
        RawPlace(
            **{k: p[k] for k in PLACE_FIELDS if k in p},
            attributes=p.get("attributes", {}),
            extra={k: p[k] for k in ("opening_hours",) if k in p},
            data_as_of=SEED_DATE,
        )
        for p in data["places"]
    ]
    texts = [RawText(**t) for t in data["texts"]]
    return places, texts


def seed_test_database(conn: Connection, city: City, embedder, seed: Path = SEED) -> BuildReport:
    """Build a seed file as the live index version. conn needs autocommit (build_index)."""
    name = conn.execute("select current_database()").fetchone()[0]
    if not name.endswith("_test"):
        raise ConfigError(
            f"refusing to seed database {name!r}: seed-test only writes to a database "
            "whose name ends in _test"
        )
    places, texts = load_seed(seed)
    return build_index(conn, city, merge(places, texts), embedder, force=True)
