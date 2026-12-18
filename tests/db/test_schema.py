import psycopg
import pytest

from engine.db import connect, migrate


def test_chunk_version_must_match_its_place(fresh_db_url):
    with connect(fresh_db_url, autocommit=True) as conn:
        migrate(conn)
        conn.execute(
            "insert into source (id, name, license, attribution, url) "
            "values ('t', 'Test', 'none', 'none', 'https://example.org')"
        )
        v1, v2 = (
            conn.execute(
                "insert into index_version (embed_model, dim) values ('m', 384) returning id"
            ).fetchone()[0]
            for _ in range(2)
        )
        place_id = conn.execute(
            "insert into place (index_version, key, source_id, source_place_id, name, lat, lon, "
            "data_as_of) values (%s, 't:p1', 't', 'p1', 'Cafe', 42.36, -71.06, current_date) "
            "returning id",
            (v1,),
        ).fetchone()[0]
        conn.execute(
            "insert into chunk (place_id, index_version, kind, text) "
            "values (%s, %s, 'profile', 'x')",
            (place_id, v1),
        )
        with pytest.raises(psycopg.errors.ForeignKeyViolation):
            conn.execute(
                "insert into chunk (place_id, index_version, kind, text) "
                "values (%s, %s, 'profile', 'x')",
                (place_id, v2),
            )


def test_only_one_live_index_version(fresh_db_url):
    with connect(fresh_db_url, autocommit=True) as conn:
        migrate(conn)
        conn.execute(
            "insert into index_version (embed_model, dim, status) values ('m', 384, 'live')"
        )
        with pytest.raises(psycopg.errors.UniqueViolation):
            conn.execute(
                "insert into index_version (embed_model, dim, status) values ('m', 384, 'live')"
            )


def test_place_rating_keeps_only_the_place_the_stars_and_the_time(fresh_db_url):
    # Nothing about the person rating: no location, IP address, cookie or user agent
    # (decision F.25).
    with connect(fresh_db_url, autocommit=True) as conn:
        migrate(conn)
        columns = {
            row[0]
            for row in conn.execute(
                "select column_name from information_schema.columns "
                "where table_name = 'place_rating'"
            )
        }
        assert columns == {"id", "created_at", "place_key", "stars"}


@pytest.mark.parametrize("stars", [0, 6, -1])
def test_place_rating_takes_1_to_5_stars_only(fresh_db_url, stars):
    with connect(fresh_db_url, autocommit=True) as conn:
        migrate(conn)
        conn.execute("insert into place_rating (place_key, stars) values ('osm:node/1', 5)")
        with pytest.raises(psycopg.errors.CheckViolation):
            conn.execute(
                "insert into place_rating (place_key, stars) values ('osm:node/1', %s)", (stars,)
            )
        with pytest.raises(psycopg.errors.CheckViolation):
            conn.execute("insert into place_rating (place_key, stars) values ('', 3)")
