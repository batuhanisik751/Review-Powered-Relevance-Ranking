# Review-Powered Relevance Ranking

A free, public place-search website for Boston. Type what you want in plain words ("quiet cafe with wifi for studying", "vegan burger near Fenway") and get ranked places, with the reason each one matched. Every result shows its source, and a "How good is it?" page reports the search quality measured against human-labeled queries.

**Status:** being rebuilt from scratch, Phase 2 of 9 (data pipeline). Every decision is logged in [docs/DECISIONS.md](docs/DECISIONS.md).

## Credit

Started as a 2025 course project by Agasti Mhatre, Praveen, Tanmay and Batuhan. That code is kept unchanged on the [`course-project-2025`](https://github.com/batuhanisik751/Review-Powered-Relevance-Ranking/tree/course-project-2025) branch.

## How it works (target design)

- **Data:** open data only: Overture Maps Places, OpenStreetMap tags and Wikivoyage text. Sources, licenses and attribution are in [docs/DATA_SOURCES.md](docs/DATA_SOURCES.md).
- **Offline (`engine/`, Python):** loads places into Postgres with pgvector, embeds their text, and runs the evaluation.
- **Online (`web/`, Next.js):** the pages and the `/api/v1` search API. A search combines keyword and embedding matches, then re-ranks them by relevance, distance and attributes.
- **Cost:** $0. It runs on free tiers only, and no account has a payment method.

## Run it locally

You need Docker Desktop, [uv](https://docs.astral.sh/uv/) and Node 22.

```bash
make up      # start Postgres (127.0.0.1:5436) and apply migrations; creates .env from .env.example
make refresh # download Boston's data, build the live index, write the OSM export
make sample  # 10 random places next to the source records they came from (SEED=n for others)
make test    # Python and web tests
make web     # Next.js dev server; GET /api/v1/health returns {"status":"ok"}
make down    # stop Postgres
```

Other targets: `make setup` (install everything), `make lint`, `make secrets` (gitleaks over the full git history) and `make help`.

`make refresh` downloads about 400 MB the first time (the Massachusetts OpenStreetMap extract and the MiniLM model) into `data/`, then only what changed; after that a refresh takes about a minute. Fetching Wikivoyage needs `WIKIMEDIA_CONTACT` in `.env` (see `.env.example`). The other models in `config/models.json` download with `uv run engine models fetch --all`; tests that need a model skip until it is there.

### The data pipeline

1. `engine fetch --city boston` saves a dated raw snapshot of each source under `data/raw/<source>/boston/`.
2. `engine index build --city boston` merges the same place across sources (within 50 m, with matching names), writes a short profile per place, splits longer text to fit the model, embeds it and loads a new index version. The new version replaces the live one in a single transaction, and only once it is complete and the database stays under 700 MB. A failed build leaves the live version as it was. A build is also refused if a source has no places or the place count drops by more than 20% (`--force` overrides, after you check the snapshots).
3. `engine export osm-attributes` writes the OpenStreetMap records behind the live index to `data/exports/` as a CSV under the ODbL, as OpenStreetMap's license asks of derived databases.

If the repo sits in an iCloud-synced folder (`~/Desktop` or `~/Documents`), `scripts/local_storage.sh` keeps `.venv`, `data/` and the Next.js build folder out of iCloud. The Makefile runs it for you.

## Continuous integration

Every push and pull request runs [.github/workflows/ci.yml](.github/workflows/ci.yml):

- **python:** ruff, then the migrations and pytest against a pgvector Postgres service container
- **web:** ESLint, type check, Vitest and a production build
- **secrets:** gitleaks over the whole git history

## License

The code is under the [MIT License](LICENSE). Data keeps its own licenses (ODbL, CDLA-Permissive-2.0, CC BY-SA), listed in [docs/DATA_SOURCES.md](docs/DATA_SOURCES.md).
