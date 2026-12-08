# Review-Powered Relevance Ranking

A free, public place-search website for Boston. Type what you want in plain words ("quiet cafe with wifi for studying", "vegan burger near Fenway") and get ranked places, with the reason each one matched. Every result shows its source, and a "How good is it?" page reports the search quality measured against human-labeled queries.

**Status:** being rebuilt from scratch, Phase 1 of 9 (repo foundation). Every decision is logged in [docs/DECISIONS.md](docs/DECISIONS.md).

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
make test    # Python and web tests
make web     # Next.js dev server; GET /api/v1/health returns {"status":"ok"}
make down    # stop Postgres
```

Other targets: `make setup` (install everything), `make lint`, `make secrets` (gitleaks over the full git history) and `make help`.

If the repo sits in an iCloud-synced folder (`~/Desktop` or `~/Documents`), `scripts/local_storage.sh` keeps `.venv`, `data/` and the Next.js build folder out of iCloud. The Makefile runs it for you.

## Continuous integration

Every push and pull request runs [.github/workflows/ci.yml](.github/workflows/ci.yml):

- **python:** ruff, then the migrations and pytest against a pgvector Postgres service container
- **web:** ESLint, type check, Vitest and a production build
- **secrets:** gitleaks over the whole git history

## License

The code is under the [MIT License](LICENSE). Data keeps its own licenses (ODbL, CDLA-Permissive-2.0, CC BY-SA), listed in [docs/DATA_SOURCES.md](docs/DATA_SOURCES.md).
