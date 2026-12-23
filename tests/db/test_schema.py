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


def test_place_rating_keeps_only_the_place_its_source_keys_the_stars_and_the_time(fresh_db_url):
    # Nothing about the person rating: no location, IP address, cookie or user agent
    # (decision F.25). The place's source keys let a rating survive a refresh that drops
    # the source whose key is place_key, while another of its sources remains.
    with connect(fresh_db_url, autocommit=True) as conn:
        migrate(conn)
        columns = {
            row[0]
            for row in conn.execute(
                "select column_name from information_schema.columns "
                "where table_name = 'place_rating'"
            )
        }
        assert columns == {"id", "created_at", "place_key", "source_keys", "stars"}


@pytest.mark.parametrize("stars", [0, 6, -1])
def test_place_rating_takes_1_to_5_stars_only(fresh_db_url, stars):
    with connect(fresh_db_url, autocommit=True) as conn:
        migrate(conn)
        insert = "insert into place_rating (place_key, source_keys, stars) values (%s, %s, %s)"
        conn.execute(insert, ("osm:node/1", ["osm:node/1"], 5))
        with pytest.raises(psycopg.errors.CheckViolation):
            conn.execute(insert, ("osm:node/1", ["osm:node/1"], stars))
        with pytest.raises(psycopg.errors.CheckViolation):
            conn.execute(insert, ("", [""], 3))
        with pytest.raises(psycopg.errors.CheckViolation):
            conn.execute(insert, ("osm:node/1", [], 3))


def test_a_place_can_only_be_open_within_the_week_and_only_by_hours_it_lists(fresh_db_url):
    with connect(fresh_db_url, autocommit=True) as conn:
        migrate(conn)
        conn.execute(
            "insert into source (id, name, license, attribution, url) "
            "values ('t', 'Test', 'none', 'none', 'https://example.org')"
        )
        version = conn.execute(
            "insert into index_version (embed_model, dim) values ('m', 384) returning id"
        ).fetchone()[0]

        def insert(key, text, minutes):
            conn.execute(
                "insert into place (index_version, key, source_id, source_place_id, name, lat, "
                "lon, data_as_of, opening_hours, open_minutes) values (%s, %s, 't', %s, 'Cafe', "
                "42.36, -71.06, current_date, %s, %s::int4multirange)",
                (version, key, key, text, minutes),
            )

        insert("t:1", "24/7", "{[0,10080)}")
        insert("t:2", "off", "{}")
        insert("t:3", "by appointment", None)
        insert("t:4", None, None)
        for text, minutes in (("x", "{[0,10081)}"), ("x", "{[-1,5)}"), (None, "{[0,5)}")):
            with pytest.raises(psycopg.errors.CheckViolation):
                insert("t:5", text, minutes)
