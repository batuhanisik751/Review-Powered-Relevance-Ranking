"""The `engine` command."""

from __future__ import annotations

import argparse
import sys
from importlib.metadata import version
from pathlib import Path

from engine.argtypes import count
from engine.config import ConfigError, load_data_dir, load_env, load_json_config, load_settings
from engine.db import (
    DatabaseUnavailable,
    GrantError,
    MigrationError,
    connect,
    database_size,
    grant_site,
    migrate,
)
from engine.eval import cli as eval_cli
from engine.index.build import BuildRefused
from engine.ingest.snapshots import SOURCES


def _parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="engine",
        description="Offline data loading, indexing and evaluation.",
    )
    parser.add_argument("--version", action="version", version=f"engine {version('rprr-engine')}")
    commands = parser.add_subparsers(dest="command", metavar="<command>")
    db = commands.add_parser("db", help="database tasks")
    db_commands = db.add_subparsers(dest="db_command", metavar="<db command>", required=True)
    db_commands.add_parser("migrate", help="apply new files in db/migrations")
    grant_site_cmd = db_commands.add_parser(
        "grant-site", help="give the website's role read access and votes (Phase 8)"
    )
    grant_site_cmd.add_argument("role", help="the role the site connects as")
    db_commands.add_parser("size", help="the database's size on disk")
    seed_test = db_commands.add_parser(
        "seed-test", help="load the web tests' seed places (only into a *_test database)"
    )
    seed_test.add_argument(
        "--seed",
        type=Path,
        help="another seed file of the same shape (default: tests/fixtures/search_seed.json)",
    )
    fetch_cmd = commands.add_parser("fetch", help="save a new raw snapshot of each source")
    fetch_cmd.add_argument("--city", required=True, help="city slug from config/cities.json")
    fetch_cmd.add_argument(
        "--source", nargs="+", choices=SOURCES, default=list(SOURCES), help="default: all"
    )
    index = commands.add_parser("index", help="search index")
    index_commands = index.add_subparsers(
        dest="index_command", metavar="<index command>", required=True
    )
    build = index_commands.add_parser(
        "build", help="build a new index version from the newest snapshots and switch it live"
    )
    build.add_argument("--city", required=True, help="city slug from config/cities.json")
    build.add_argument("--model", help="model key from config/models.json (default: the default)")
    build.add_argument(
        "--force",
        action="store_true",
        help="switch live even if a source is missing or the place count dropped a lot",
    )
    waiting = build.add_mutually_exclusive_group()
    waiting.add_argument(
        "--no-switch",
        action="store_true",
        help="leave the new version waiting; `engine index promote` switches it live",
    )
    waiting.add_argument(
        "--experiment",
        action="store_true",
        help="an eval-only version for comparing models; never gated or switched live",
    )
    promote_cmd = index_commands.add_parser(
        "promote", help="switch the version built with --no-switch live"
    )
    promote_cmd.add_argument("--version", type=int, dest="version_id", help="a version id")
    index_commands.add_parser(
        "drop-experiments", help="delete every experiment version built with --experiment"
    )
    index_commands.add_parser(
        "rollback",
        help="switch the previous version back live (kept until the next build starts)",
    )
    export = commands.add_parser("export", help="data files to publish")
    export_commands = export.add_subparsers(
        dest="export_command", metavar="<export command>", required=True
    )
    export_commands.add_parser(
        "osm-attributes",
        help="the live index's OSM records and OSM-derived towns as ODbL CSVs in DATA_DIR/exports",
    )
    inspect_cmd = commands.add_parser("inspect", help="spot checks")
    inspect_commands = inspect_cmd.add_subparsers(
        dest="inspect_command", metavar="<inspect command>", required=True
    )
    sample_cmd = inspect_commands.add_parser(
        "sample", help="random live places next to their raw source records"
    )
    sample_cmd.add_argument("--n", type=count, default=10, help="how many places (default 10)")
    sample_cmd.add_argument("--seed", type=int, default=0, help="same seed, same places")
    drift_cmd = inspect_commands.add_parser(
        "embed-drift",
        help="how far the same chunk text's embedding moved between two index versions",
    )
    drift_cmd.add_argument("--a", type=int, required=True, help="one index version id")
    drift_cmd.add_argument("--b", type=int, required=True, help="the other index version id")
    legacy = commands.add_parser("legacy", help="the 2025 rankers, as baselines")
    legacy.add_argument("--method", choices=["tfidf", "minilm-location"], required=True)
    legacy.add_argument("--q", required=True, help="the query")
    legacy.add_argument("--lat", type=float, help="user latitude (minilm-location)")
    legacy.add_argument("--lon", type=float, help="user longitude (minilm-location)")
    legacy.add_argument("--k", type=int, default=10, help="how many results (default 10)")
    gazetteer = commands.add_parser("gazetteer", help="place names for the query parser")
    gazetteer_commands = gazetteer.add_subparsers(
        dest="gazetteer_command", metavar="<gazetteer command>", required=True
    )
    gazetteer_commands.add_parser(
        "build", help="write config/gazetteer.json (downloads Natural Earth places once)"
    )
    areas = commands.add_parser("areas", help="the neighborhoods and towns with a page")
    areas_commands = areas.add_subparsers(
        dest="areas_command", metavar="<areas command>", required=True
    )
    areas_commands.add_parser(
        "build", help="write config/areas.json from the fetched OSM extract and the live index"
    )
    stations = commands.add_parser("stations", help="the T's stations, to search near")
    stations_commands = stations.add_subparsers(
        dest="stations_command", metavar="<stations command>", required=True
    )
    stations_commands.add_parser(
        "build", help="write config/stations.json from the fetched OSM extract"
    )
    models = commands.add_parser("models", help="embedding models")
    model_commands = models.add_subparsers(
        dest="models_command", metavar="<models command>", required=True
    )
    fetch = model_commands.add_parser("fetch", help="download pinned model files into DATA_DIR")
    which = fetch.add_mutually_exclusive_group()
    which.add_argument(
        "key", nargs="?", help="model key from config/models.json (default: the default)"
    )
    which.add_argument("--all", action="store_true", help="every model in config/models.json")
    eval_cli.add_parser(commands)
    return parser


def _db_grant_site(role: str) -> int:
    with connect(load_settings().database_url, autocommit=True) as conn:
        grant_site(conn, role)
    print(
        f"granted {role}: reads every table, adds votes and ratings, counts searches, "
        "statement_timeout 3s"
    )
    return 0


def _db_size() -> int:
    with connect(load_settings().database_url, autocommit=True) as conn:
        size = database_size(conn)
        name = conn.execute("select current_database()").fetchone()[0]
    print(f"{size / 1e6:.0f} MB ({name})")
    return 0


def _db_migrate() -> int:
    with connect(load_settings().database_url, autocommit=True) as conn:
        applied = migrate(conn)
    for name in applied:
        print(f"applied {name}")
    if not applied:
        print("database is up to date")
    return 0


def _db_seed_test(seed: Path | None = None) -> int:
    from engine.index.embed import Embedder
    from engine.seed import SEED, seed_test_database
    from engine.sources.base import load_city

    city = load_city(load_json_config("cities")["cities"][0]["slug"])
    with connect(load_settings().database_url, autocommit=True) as conn:
        embedder = Embedder(load_json_config("models")["default"], load_data_dir() / "models")
        report = seed_test_database(conn, city, embedder, seed or SEED)
    print(f"seeded {report.places} places, {report.chunks} chunks (version {report.version_id})")
    return 0


def _fetch(city_slug: str, sources: list[str]) -> int:
    from engine.ingest.snapshots import make_adapter, take_snapshot
    from engine.sources.base import load_city

    city = load_city(city_slug)
    data_dir = load_data_dir()
    for source in dict.fromkeys(sources):
        out = take_snapshot(make_adapter(source, data_dir), city, data_dir)
        print(f"{source}: {out}")
    return 0


def _index_build(
    city_slug: str, model: str | None, force: bool, switch: bool = True, *, experiment: bool = False
) -> int:
    from collections import Counter

    from engine.index.build import build_index, format_report
    from engine.index.embed import Embedder
    from engine.ingest import snapshots
    from engine.sources.base import load_city

    city = load_city(city_slug)
    data_dir = load_data_dir()
    database_url = load_settings().database_url  # fail on a missing URL before the slow part
    folders = None
    if experiment:
        # The live version's snapshots, so the comparison differs in the model only.
        with connect(database_url) as conn:
            live_city, folders = snapshots.live_snapshots(conn)
        if live_city.slug != city.slug:
            raise ConfigError(
                f"the live index is for {live_city.slug}; build experiments for that city"
            )
        print("experiment: reading the live version's snapshots")
    places, notes = snapshots.gather(city, data_dir, folders=folders)
    for source, skipped in notes["skipped"].items():
        print(f"{source} snapshot {notes['snapshots'][source]}; skipped {skipped or 'none'}")
    merge_counts = Counter(notes["merge"])
    print(f"merged into {merge_counts.pop('places')} places; {dict(merge_counts)}")
    embedder = Embedder(model or load_json_config("models")["default"], data_dir / "models")
    with connect(database_url, autocommit=True) as conn:
        report = build_index(
            conn,
            city,
            places,
            embedder,
            fetched_at=notes["fetched_at"],
            snapshots=notes["snapshots"],
            expect_sources=SOURCES,
            force=force,
            switch=switch,
            experiment=experiment,
        )
    print(format_report(report))
    return 0


def _index_promote(version_id: int | None) -> int:
    from engine.index.build import promote

    with connect(load_settings().database_url, autocommit=True) as conn:
        live = promote(conn, version_id)
    print(f"index version {live} is live")
    return 0


def _index_rollback() -> int:
    from engine.index.build import rollback

    with connect(load_settings().database_url, autocommit=True) as conn:
        before = conn.execute("select id from index_version where status = 'live'").fetchone()
        live = rollback(conn)
    print(
        f"index version {live} is live again; version {before[0]} is kept, "
        "so another rollback switches back to it"
    )
    return 0


def _index_drop_experiments() -> int:
    from engine.index.build import drop_experiments

    with connect(load_settings().database_url, autocommit=True) as conn:
        dropped = drop_experiments(conn)
    print(f"dropped {dropped} experiment version" + ("" if dropped == 1 else "s"))
    return 0


def _export_osm() -> int:
    from engine.export import osm_members, osm_towns, write_osm_export, write_osm_towns
    from engine.ingest.snapshots import live_snapshots

    out = load_data_dir() / "exports"
    with connect(load_settings().database_url, autocommit=True) as conn:
        _, snapshots = live_snapshots(conn)
        if "osm" not in snapshots:
            raise ConfigError("the live index has no OSM snapshot recorded; rebuild it")
        paths = (
            write_osm_export(osm_members(conn), snapshots["osm"], out),
            write_osm_towns(osm_towns(conn), snapshots["osm"], out),
        )
    for path in paths:
        print(f"wrote {path}")
    return 0


def _inspect_sample(n: int, seed: int) -> int:
    from engine.ingest.snapshots import live_snapshots, make_adapter
    from engine.inspect import format_sample, sample

    with connect(load_settings().database_url, autocommit=True) as conn:
        _, snapshots = live_snapshots(conn)
        places = sample(conn, n, seed)
    records = {}
    for source, folder in snapshots.items():
        for raw in make_adapter(source, load_data_dir()).places(folder):
            records[(source, raw.source_place_id)] = raw
    print(format_sample(places, lambda source, ref: records.get((source, ref))))
    return 0


def _inspect_embed_drift(a: int, b: int) -> int:
    from engine.inspect import embed_drift

    with connect(load_settings().database_url, autocommit=True) as conn:
        try:
            report = embed_drift(conn, a, b)
        except ValueError as exc:
            print(f"engine: {exc}", file=sys.stderr)
            return 1
    print(
        f"versions {a} and {b}: {report.pairs} chunk texts in both, "
        f"largest cosine distance {report.max_cos_distance:.1e}"
    )
    return 0


def _legacy(method: str, query: str, lat: float | None, lon: float | None, k: int) -> int:
    from engine.legacy import legacy_minilm_location, legacy_tfidf, load_corpus

    if not query.strip():
        raise ConfigError("--q must not be blank")
    if method == "minilm-location" and (lat is None or lon is None):
        raise ConfigError("minilm-location needs --lat and --lon")
    if lat is not None and not -90 <= lat <= 90:
        raise ConfigError("--lat must be from -90 to 90")
    if lon is not None and not -180 <= lon <= 180:
        raise ConfigError("--lon must be from -180 to 180")
    if k < 1:
        raise ConfigError("--k must be 1 or more")
    with connect(load_settings().database_url) as conn:
        docs = load_corpus(conn)
    if not docs:
        raise ConfigError("no live index version; run engine index build first")
    if method == "tfidf":
        ranked = legacy_tfidf(docs, query, k)
    else:
        from engine.index.embed import Embedder

        print(f"embedding {len(docs)} places with minilm (the 2025 model)...", file=sys.stderr)
        embedder = Embedder("minilm", load_data_dir() / "models")
        ranked = legacy_minilm_location(docs, query, lat, lon, embedder, k)
    names = {d.key: d.name for d in docs}
    for i, (key, score) in enumerate(ranked, 1):
        print(f"{i:>2}. {score:8.4f}  {names[key]}  ({key})")
    return 0


def _areas_build() -> int:
    from engine.areas import build_areas, suburbs, write_areas
    from engine.config import CONFIG_DIR
    from engine.sources.base import load_city
    from engine.sources.osm import extract_towns

    with connect(load_settings().database_url) as conn:
        places = conn.execute(
            "select p.lat, p.lon from place p join index_version v on v.id = p.index_version "
            "where v.status = 'live'"
        ).fetchall()
    if not places:
        raise ConfigError("no live index; build one first (make refresh)")
    cities = {}
    for entry in load_json_config("cities")["cities"]:
        city = load_city(entry["slug"])
        extract = load_data_dir() / "cache" / "osm" / (city.osm_extract or "").rsplit("/", 1)[-1]
        if not city.osm_extract or not extract.exists():
            raise ConfigError(f"no OpenStreetMap extract for {city.slug}; run engine fetch first")
        cities[city.slug] = build_areas(
            suburbs(extract, city), extract_towns(extract, city), places, city
        )
        kinds = [a["kind"] for a in cities[city.slug]]
        print(
            f"{city.slug}: {kinds.count('neighborhood')} neighborhoods, {kinds.count('town')} towns"
        )
    out = CONFIG_DIR / "areas.json"
    write_areas(cities, out)
    print(f"wrote {out}")
    return 0


def _stations_build() -> int:
    from engine.config import CONFIG_DIR
    from engine.sources.base import load_city
    from engine.stations import build_stations, read_osm, write_stations

    cities = {}
    for entry in load_json_config("cities")["cities"]:
        city = load_city(entry["slug"])
        extract = load_data_dir() / "cache" / "osm" / (city.osm_extract or "").rsplit("/", 1)[-1]
        if not city.osm_extract or not extract.exists():
            raise ConfigError(f"no OpenStreetMap extract for {city.slug}; run engine fetch first")
        lines, stations = cities[city.slug] = build_stations(read_osm(extract, city))
        counts = ", ".join(
            f"{sum(key in s['lines'] for s in stations)} {line['name']}"
            for key, line in lines.items()
        )
        print(f"{city.slug}: {len(stations)} stations ({counts})")
    out = CONFIG_DIR / "stations.json"
    write_stations(cities, out)
    print(f"wrote {out}")
    return 0


def _gazetteer_build() -> int:
    import json

    from engine.config import CONFIG_DIR
    from engine.gazetteer import (
        NE_BASE,
        NE_FILES,
        NE_SHA256,
        area_features,
        build_gazetteer,
        fetch_pinned,
        read_dbf,
        widened_bbox,
        write_gazetteer,
    )
    from engine.ingest.snapshots import latest_snapshot, make_adapter
    from engine.sources.base import load_city
    from engine.sources.http import download

    cache = load_data_dir() / "cache" / "naturalearth"
    cache.mkdir(parents=True, exist_ok=True)
    for name in NE_FILES:
        fetch_pinned(NE_BASE + name, cache / name, NE_SHA256[name], download)
    cities = [load_city(c["slug"]) for c in load_json_config("cities")["cities"]]
    pages, local = [], {}
    for city in cities:
        local[city.slug] = []
        for source in SOURCES:
            snapshot = latest_snapshot(load_data_dir(), source, city)
            if snapshot is None:
                raise ConfigError(f"no {source} snapshot for {city.slug}; run engine fetch first")
            if source == "wikivoyage":
                pages += json.loads((snapshot / "pages.json").read_text())
            adapter = make_adapter(source, load_data_dir())
            local[city.slug] += [(p.name, p.city, p.address) for p in adapter.places(snapshot)]
    radius = load_json_config("weights")["freeRadiusKm"]
    features = {}
    for city in cities:
        extract = load_data_dir() / "cache" / "osm" / (city.osm_extract or "").rsplit("/", 1)[-1]
        if not city.osm_extract or not extract.exists():
            raise ConfigError(f"no OpenStreetMap extract for {city.slug}; run engine fetch first")
        features[city.slug] = area_features(extract, widened_bbox(city, radius))
    rows = list(read_dbf(cache / NE_FILES[0]))
    data = build_gazetteer(rows, pages, local, cities, radius, features)
    out = CONFIG_DIR / "gazetteer.json"
    write_gazetteer(data, out)
    for slug, names in data["cities"].items():
        print(
            f"{slug}: {len(names['aliases'])} aliases, {len(names['areas'])} areas, "
            f"{len(names['neighborhoods'])} other neighborhoods, "
            f"{len(names['localities'])} localities"
        )
    print(f"outside: {len(data['outside'])} names; wrote {out}")
    return 0


def _models_fetch(key: str | None, every: bool) -> int:
    from engine.index.embed import fetch_model, model_spec

    config = load_json_config("models")
    keys = [m["key"] for m in config["models"]] if every else [key or config["default"]]
    for name in keys:
        model_spec(name)  # unknown keys fail before any download
    for name in keys:
        folder = fetch_model(name, load_data_dir() / "models")
        print(f"{name}: {folder}")
    return 0


def main(argv: list[str] | None = None) -> int:
    try:
        load_env()
    except ConfigError as exc:
        print(f"engine: {exc}", file=sys.stderr)
        return 1
    parser = _parser()
    args = parser.parse_args(argv)
    try:
        if args.command is None:
            parser.print_help()
            return 0
        if args.command == "db" and args.db_command == "grant-site":
            return _db_grant_site(args.role)
        if args.command == "db" and args.db_command == "size":
            return _db_size()
        if args.command == "db" and args.db_command == "migrate":
            return _db_migrate()
        if args.command == "db" and args.db_command == "seed-test":
            return _db_seed_test(args.seed)
        if args.command == "fetch":
            return _fetch(args.city, args.source)
        if args.command == "index" and args.index_command == "build":
            return _index_build(
                args.city,
                args.model,
                args.force,
                not args.no_switch,
                experiment=args.experiment,
            )
        if args.command == "index" and args.index_command == "promote":
            return _index_promote(args.version_id)
        if args.command == "index" and args.index_command == "rollback":
            return _index_rollback()
        if args.command == "index" and args.index_command == "drop-experiments":
            return _index_drop_experiments()
        if args.command == "export" and args.export_command == "osm-attributes":
            return _export_osm()
        if args.command == "inspect" and args.inspect_command == "sample":
            return _inspect_sample(args.n, args.seed)
        if args.command == "inspect" and args.inspect_command == "embed-drift":
            return _inspect_embed_drift(args.a, args.b)
        if args.command == "legacy":
            return _legacy(args.method, args.q, args.lat, args.lon, args.k)
        if args.command == "areas" and args.areas_command == "build":
            return _areas_build()
        if args.command == "stations" and args.stations_command == "build":
            return _stations_build()
        if args.command == "gazetteer" and args.gazetteer_command == "build":
            return _gazetteer_build()
        if args.command == "models" and args.models_command == "fetch":
            return _models_fetch(args.key, args.all)
        if args.command == "eval":
            return eval_cli.run(args)
        parser.error(f"unknown command {args.command}")
    except (ConfigError, DatabaseUnavailable, GrantError, MigrationError, BuildRefused) as exc:
        print(f"engine: {exc}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
