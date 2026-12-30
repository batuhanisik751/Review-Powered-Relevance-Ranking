# bostonbites

**bostonbites** is a free search for Boston food and drink. Type what you want in plain words ("quiet cafe with wifi for studying", "vegan burger near Fenway") and get ranked places, each with the words that matched it and the open data it came from. It runs on free tiers only, for $0 a month, and its ranking is measured against graded test searches rather than guessed: on 20 held-out searches it beats the 2025 course ranker, 0.772 to 0.679 nDCG@10 (see [Evaluation](#evaluation)).

![Results for "quiet cafe with wifi": a slider from Best match to Closest and filter buttons above a ranked list of cafes, the first with its address, opening hours, visitor rating, relevance score out of 100 with its parts, matching text and sources, beside a map of the results](docs/images/search.png)

<sub>The results page, 2026-12-30. Map: OpenFreeMap © OpenMapTiles, data from OpenStreetMap (© OpenStreetMap contributors, ODbL).</sub>

**Status:** Launched on 2026-12-17. The site is public at https://bostonbites.vercel.app. Its search-quality numbers are in (see [Evaluation](#evaluation)). Every decision is logged in [docs/DECISIONS.md](docs/DECISIONS.md).

## Credit

Started as a 2025 course project by Agasti Mhatre, Praveen, Tanmay and the repository's maintainer. That code is kept unchanged on the [`course-project-2025`](../../tree/course-project-2025) branch.

## How it works

```mermaid
flowchart LR
  subgraph sources["Open data"]
    overture["Overture Maps Places"]
    osm["OpenStreetMap extract"]
    wikivoyage["Wikivoyage"]
  end
  subgraph engine["engine/ (Python), monthly Refresh workflow"]
    fetch["Fetch dated snapshots"] --> build["Merge places, write profiles, embed them"]
    build --> gate{"Eval gate"}
    gate --> promote["Switch the new index live"]
  end
  db[("Neon Postgres + pgvector")]
  subgraph web["web/ (Next.js on Vercel)"]
    pages["Pages"]
    api["/api/v1 search API"]
  end
  visitor(["Visitor"])
  tiles["OpenFreeMap tiles"]
  sources --> fetch
  build --> db
  promote --> db
  pages --> db
  api --> db
  visitor --> pages
  visitor --> api
  visitor --> tiles
```

- **Data:** open data only: Overture Maps Places, OpenStreetMap tags and Wikivoyage text. Sources, licenses and attribution are in [docs/DATA_SOURCES.md](docs/DATA_SOURCES.md).
- **Offline (`engine/`, Python):** loads places into Postgres with pgvector, embeds their text, and runs the evaluation. The Refresh workflow does this on the 25th of each month. Before a new index goes live, the eval gate compares it with the live one; until the labeled queries exist it has nothing to compare, and lets it through.
- **Online (`web/`, Next.js):** the pages and the `/api/v1` search API. A search embeds the query on the server, combines keyword and embedding matches, then re-ranks them by relevance, distance and attributes. Each result shows its relevance out of 100 with the parts that count in that search (decision F.24) and what it lacks of the features asked for (decision F.28). Filter buttons keep only the places listed with a feature, such as wifi or takeout (decision F.30), or listed as open now (decision F.36). A slider puts places close to the visitor higher (decision F.39), and each place's page lists others like it (decision F.40). Naming a T stop searches around it, and each place's page says which stop is nearest (decision F.42). Visitors can rate places 1 to 5 stars, stored with nothing about them (decision F.25). They can also keep "Want to try" and "Been" lists in their own browser, with no account, and share one as a link that holds the list itself (decisions F.26 and F.27). Each neighborhood of Boston and each town around it has a page, with places a travel guide describes, a map and every place by kind (decision F.32).
- **Watching it:** the Health workflow calls `/api/v1/health` every hour and fails, opening an issue for the owner, if the site is down, the data is stale or the day's search budget runs out.

## What it costs: $0

No account the project uses has a payment method, and every service below stops or pauses at its limit instead of billing. The monthly cost audit in [docs/RUNBOOK.md](docs/RUNBOOK.md) checks both.

| Part | Service and plan | At the limit |
|---|---|---|
| Website, search API, query embedding | [Vercel Hobby](https://vercel.com/docs/plans/hobby) | Hobby can't buy more usage, and an account over its included usage can be paused ([fair-use guidelines](https://vercel.com/docs/limits/fair-use-guidelines), read 2026-12-11) |
| Database | [Neon Free](https://neon.com/faqs/free-plan-limits-and-quotas): Postgres with pgvector at 0.25 CU, scaling to zero when idle | No overage billing on Free; compute stops until the next month (read 2026-12-08) |
| CI, health checks, monthly refresh | GitHub Actions on standard runners, public repository | [Free for public repositories](https://docs.github.com/en/billing/concepts/product-billing/github-actions) (read 2026-12-08) |
| Map tiles | [OpenFreeMap](https://openfreemap.org) public instance | No keys and no request limits; best effort, so the results list works without the map (read 2026-12-08) |
| Place data | Overture Maps (public buckets), OpenStreetMap (Geofabrik extract), Wikivoyage | Read without an account, once per refresh |
| Embedding model | [all-MiniLM-L6-v2](https://huggingface.co/Xenova/all-MiniLM-L6-v2) (ONNX, Apache-2.0), run inside the functions | No account or API |
| Domain | `bostonbites.vercel.app` | Free subdomain |

Vercel's free usage is shared by every site on the owner's account, so bostonbites guards its own: at most 100 full searches a day (`fullSearchesPerDay` in [config/usage.json](config/usage.json); past it, search matches keywords only and never loads the model), a per-address rate limit in Vercel's firewall, pages served from the cache, and the Health workflow's daily-budget check. Decisions 9.1 to 9.5 explain each.

## Run it locally

You need Docker Desktop, [uv](https://docs.astral.sh/uv/) and Node 22.

```bash
make up      # start Postgres (127.0.0.1:5436) and apply migrations; creates .env from .env.example
make refresh # download Boston's data, build a new index, gate it on the eval, switch it live, write the OSM export
make sample  # 10 random places next to the source records they came from (SEED=n for others)
make label   # grade pooled search results for the eval (resumable; see Evaluation)
make test    # Python and web tests
make e2e     # browser suites: smoke, accessibility (axe) and keyboard, on a production build
make web     # Next.js dev server on :3000 (the API: docs/API.md; GET /api/v1/health checks it)
make down    # stop Postgres
```

Other targets: `make setup` (install everything), `make lint`, `make secrets` (gitleaks over the full git history) and `make help`.

`make e2e` needs `make up` and runs in your installed Google Chrome; `make e2e PW_CHANNEL=` uses Playwright's own Chromium instead (`cd web && npx playwright install chromium` first). It makes a database `rprr_web_e2e_test` from the made-up places in `tests/fixtures/e2e_seed.json`, builds the site and serves it on 127.0.0.1:3231. `cd web && npm run e2e:screenshots` saves every page at 1280 px and 375 px to `web/e2e/screenshots/`.

`make refresh` downloads about 400 MB the first time (the Massachusetts OpenStreetMap extract and the MiniLM model) into `data/`, then only what changed; after that a refresh takes about a minute. Fetching Wikivoyage needs `WIKIMEDIA_CONTACT` in `.env` (see `.env.example`). The other models in `config/models.json` download with `uv run engine models fetch --all`; tests that need a model skip until it is there.

### The data pipeline

1. `engine fetch --city boston` saves a dated raw snapshot of each source under `data/raw/<source>/boston/`.
2. `engine index build --city boston` merges the same place across sources (within 50 m, with matching names), writes a short profile per place, splits longer text to fit the model, embeds it and loads a new index version. The new version replaces the live one in a single transaction, and only once it is complete and the database stays under 700 MB. A failed build leaves the live version as it was. A build is also refused if a source has no places or the place count drops by more than 20% (`--force` overrides, after you check the snapshots). `make refresh` builds with `--no-switch`, so the finished version waits; `engine eval gate` compares it with the live one, and `make refresh` runs `engine index promote` only if the gate passed (see Evaluation). Promote itself checks no metrics: run by hand, it switches the newest finished version live without the gate. The version it replaces is kept until the next build starts, so `engine index rollback` can switch it back (and a second rollback goes forward again). A version a crashed build left behind is never promoted.
3. `engine export osm-attributes` writes the OpenStreetMap records behind the live index, and the towns places took from OpenStreetMap's boundaries, to `data/exports/` as CSVs under the ODbL, as OpenStreetMap's license asks of derived databases.
4. `engine gazetteer build` writes `config/gazetteer.json`, the place names the query parser knows: Boston's neighborhoods and squares with their location (from the OpenStreetMap extract that `engine fetch` downloads) and the Wikivoyage district names, nearby towns (from the places' addresses), plus places outside the covered cities (Natural Earth), so "pizza in san francisco" gets "search covers the Boston area" instead of wrong results.
5. `engine areas build` writes `config/areas.json`, the outlines behind the neighborhood pages, from the same extract and the live index's places.
6. `engine stations build` writes `config/stations.json`, the T's stations with their lines, from the same extract, so "coffee near Park Street station" searches around the stop (decision F.42).

The 2025 course project's two rankers run on the live index as baselines: `uv run engine legacy --method tfidf --q "cafe with great lattes"`, or `--method minilm-location` with `--lat` and `--lon`. How they differ from the 2025 notebook is listed in `engine/legacy.py`.

## Evaluation

The ranking is measured against graded relevance labels, not guessed. The method, the numbers and their limits are in [docs/EVAL.md](docs/EVAL.md).

**Results (test split, 20 queries, run once on 2026-12-16).** bostonbites is `hybrid`; the 2025 course rankers are `legacy_tfidf` and `legacy_minilm_location`. Means with 95% bootstrap intervals; every pooled place is graded automatically against `eval/RUBRIC.md`.

| System | nDCG@10 | MRR@10 | P@5 | Recall@50 | judged@10 | p50 ms | p95 ms |
|---|---|---|---|---|---|---|---|
| legacy_tfidf | 0.681 (0.548–0.809) | 0.747 (0.582–0.896) | 0.630 (0.470–0.780) | 0.701 (0.572–0.821) | 1.000 (1.000–1.000) | — | — |
| legacy_minilm_location | 0.679 (0.574–0.782) | 0.863 (0.725–0.975) | 0.690 (0.540–0.840) | 0.552 (0.447–0.655) | 1.000 (1.000–1.000) | — | — |
| lexical | 0.726 (0.602–0.841) | 0.842 (0.708–0.950) | 0.710 (0.540–0.870) | 0.595 (0.490–0.698) | 1.000 (1.000–1.000) | 15 | 32 |
| dense | 0.737 (0.632–0.833) | 0.900 (0.775–1.000) | 0.730 (0.590–0.850) | 0.776 (0.678–0.865) | 1.000 (1.000–1.000) | 16 | 27 |
| hybrid | 0.772 (0.665–0.874) | 0.877 (0.758–0.975) | 0.750 (0.600–0.890) | 0.878 (0.788–0.946) | 1.000 (1.000–1.000) | 18 | 28 |

Against the 2025 baseline, hybrid's nDCG@10 is +0.093 higher (95% CI +0.005 to +0.183, p = 0.040): a real gain whose size is uncertain with 20 queries. The dev results, the experiments and the limits are in [docs/EVAL.md](docs/EVAL.md); the site's How it works page shows both splits.

1. **Queries:** `eval/queries.yaml` holds 60 queries (40 dev for tuning, 20 test used once at the end), each tagged with intents. `uv run engine eval queries check` lists problems and counts per intent; `uv run engine eval queries freeze` records the file's hash in `eval/queries.lock`, after which an edit is refused until it is frozen again.
2. **Pool:** `uv run engine eval pool` runs the five systems on every query and adds each one's top 10 to `eval/pool.tsv`. It prints no metrics. The systems are the two 2025 rankers (`legacy_tfidf`, `legacy_minilm_location`) plus `lexical`, `dense` and `hybrid` through the real search API.
3. **Labels:** `make label` shows one pooled place at a time (name, categories, attributes, a text snippet and an OpenStreetMap link, never which system found it or where it ranked). Press 0 not relevant, 1 marginal, 2 relevant, 3 ideal; `s` skips, `b` goes back, `q` or Ctrl-C quits. Every grade is saved to `eval/qrels/qrels.tsv` as you press it, and the next session resumes where you stopped. Places for dev queries come first, since the refresh gate reads only dev labels, and the progress line counts the dev places left. `uv run engine eval check` shows what's left.
4. **Run and report:** `uv run engine eval run --systems legacy_tfidf,legacy_minilm_location,lexical,dense,hybrid --split dev` saves runs to `eval/runs/` and writes `eval/reports/<date>-dev.md`: nDCG@10, MRR@10, P@5, Recall@50 and judged@10 with 95% bootstrap intervals, warm latency, nDCG@10 per intent, and the five worst queries. The test split needs `--final`.
5. **After a failed gate:** `engine eval gate` prints both versions' nDCG@10, judged@10 and orphan labels, and saves its runs to `eval/runs/gate/`. A low judged@10 for the new version means its new places are unlabeled: pool them with `uv run engine eval pool --add-run <the gate's new-version run> --index-version <id>`, grade them with `uv run engine eval label --index-version <id>` (the gate prints both commands), then run the gate again. The details are in docs/EVAL.md.

6. **Experiments (Phase 5):** each file in `eval/experiments/` asks one question on the dev split, and its first variant is the control. After the dev labels are in, the order is:
   1. **Models:** after `uv run engine db migrate` (which adds the experiment status), `uv run engine index build --city boston --model arctic-s --experiment` builds an experiment version from the live version's snapshots. It is never promoted, and it leaves the live version and a version waiting for promote alone; `npm run fetch-model arctic-s` (in `web`) gives the site the model. Then `uv run engine eval experiment eval/experiments/5.1-models.yaml`.
   2. **Chunks and fusion:** `uv run engine eval experiment eval/experiments/5.2-chunks.yaml`, then `5.3-fusion.yaml`.
   3. **Places no one graded:** an experiment prints its 3 finalists, and any whose judged@10 is under 0.9. Run it again with `--pool-finalists`, grade the new pairs (`make label`), then run it once more.
   4. **Weights:** put the winners so far in `eval/experiments/5.4-weights.yaml` (its `model:` and `fixed:`), then `uv run engine eval tune eval/experiments/5.4-weights.yaml`. It changes one setting at a time, keeps a change only if dev nDCG@10 rises by at least 0.01, saves every weight set's run, and writes `5.4-weights.result.json` with each one's nDCG@10 and judged@10. It never writes `config/weights.json`. As with experiments, if any of the 3 best weight sets has judged@10 under 0.9, run it again with `--pool-finalists`, grade, and run it once more.
   5. **Freeze:** copy the winning settings into `config/weights.json` (and the model into `config/models.json`, then rebuild the live index), recapture `tests/fixtures/search_ranking.json` (see `tests/fixtures/README.md`), and record the choices in `docs/DECISIONS.md`.
   6. **Latency:** `uv run engine eval latency` times 200 warm hybrid searches over the dev queries and exits 1 when p95 is over 500 ms (`--requests`, `--budget-ms`). `--base-url` times another server started with `EVAL_MODE=1`; the deployed site isn't one (decision F.7).
   7. **Test split, once:** `uv run engine eval run --systems legacy_tfidf,legacy_minilm_location,lexical,dense,hybrid --split test --final`. A second test run is refused unless it gives a reason, `--again "<reason>"`, which the report prints.
   8. `uv run engine index drop-experiments` deletes the experiment versions.

   Every experiment writes its runs to `eval/runs/experiments/<id>/` and one line in docs/EVAL.md's experiment log, replacing that experiment's earlier line.

The API systems run on a production build served on 127.0.0.1:3241 with `EVAL_MODE=1`, which the commands start and stop themselves (`--base-url` uses a server you started). Only in that mode does the search API also take `mode` (`lexical`, `dense` or `hybrid`), `weights` (JSON, overriding `config/weights.json`) and `indexVersion` (a live, building or experiment version id). Each answer says which version and which embedding model (`embedModel`) served it, and the query is embedded with that version's own model.

Labels and runs hold place keys (`overture:<id>`, `osm:node/<id>`), never database row ids. A label still counts after a refresh merges its place under another source's key; labels whose place is gone are reported as orphans.

## Search API

`/api/v1` has search (`GET` without a location, `POST` with one), place pages by key, the covered cities, health, the eval metrics, anonymous feedback and visitor ratings. [docs/API.md](docs/API.md) documents every endpoint, parameter, error code and cache rule, with examples. A visitor's location only ever travels in a POST body, so it is never in a URL, a log or a cache.

```bash
curl "http://localhost:3000/api/v1/search?q=pizza+in+the+north+end&limit=5"
curl -X POST http://localhost:3000/api/v1/search -H 'content-type: application/json' \
  -d '{"q": "vegan burger", "lat": 42.3588, "lon": -71.0578, "limit": 5}'
```

The query is embedded on the server with the model files in `web/models`, which `npm run fetch-model` copies from `data/models` (or `DATA_DIR`) or downloads, checked against `config/models.json`; set `MODEL_DIR` to keep them elsewhere. Full-text matching uses the first 16 distinct words that aren't stopwords.

**Attribution:** evidence text from Wikivoyage comes with `attribution` (the article URL, its license, CC BY-SA 4.0, and `licenseUrl`), which must be shown with the text. Place data is from Overture Maps and OpenStreetMap; see [docs/DATA_SOURCES.md](docs/DATA_SOURCES.md).

If the repo sits in an iCloud-synced folder (`~/Desktop` or `~/Documents`), `scripts/local_storage.sh` keeps `.venv`, `data/` and the Next.js build folder out of iCloud. The Makefile runs it for you.

## Continuous integration

Every push and pull request runs [.github/workflows/ci.yml](.github/workflows/ci.yml):

- **python:** ruff, then the migrations and pytest against a pgvector Postgres service container
- **web:** ESLint, type check, Vitest (against a seeded test database in a pgvector service container, with the embedding model) and a production build on a database with no tables
- **e2e:** every browser suite in `web/e2e` (smoke, accessibility, keyboard, layout shift, caching, the search budget and more) on a production build
- **secrets:** gitleaks over the whole git history

Two scheduled workflows run on `main`: [Health](.github/workflows/health.yml) every hour and [Refresh](.github/workflows/refresh.yml) on the 25th of each month ([docs/RUNBOOK.md](docs/RUNBOOK.md)).

## Data and credits

- **Places:** [Overture Maps Places](https://docs.overturemaps.org/attribution/). Each upstream provider keeps its license: CDLA-Permissive-2.0 for most, CC0-1.0 for AllThePlaces, and Apache-2.0 for Foursquare, whose notice and the changes made to its data are in [docs/API.md](docs/API.md#attribution). Shown with OpenStreetMap data as "© OpenStreetMap contributors, Overture Maps Foundation".
- **Attributes, neighborhoods and T stops:** [OpenStreetMap](https://www.openstreetmap.org/copyright), © OpenStreetMap contributors, under the ODbL, `config/areas.json` (the outlines on the neighborhood pages) and `config/stations.json` (the T stops) included. Each refresh publishes the OpenStreetMap-derived attribute table, and the towns places took from OpenStreetMap's boundaries, under the ODbL on the [Releases page](../../releases).
- **Descriptions:** [Wikivoyage](https://en.wikivoyage.org/wiki/Wikivoyage:Copyleft), CC BY-SA 4.0; every excerpt links to its article and names its license.
- **Map:** OpenFreeMap © OpenMapTiles, data from OpenStreetMap, credited on the map itself.
- **Names of places outside the covered area** (so a search for one says it isn't covered): [Natural Earth](https://www.naturalearthdata.com/about/terms-of-use/), public domain.
- **Embedding model:** [all-MiniLM-L6-v2](https://huggingface.co/sentence-transformers/all-MiniLM-L6-v2), Apache-2.0.
- **Fonts:** Inter, under the SIL Open Font License 1.1, served from the site; code-like terms use the device's own monospace font.
- **Icons:** eight outline icons from [Tabler Icons](https://tabler.io/icons) (MIT), copied into `web/components/icons/` with their license.
- **Google Maps:** each place links to a Google Maps search for it ([Maps URLs](https://developers.google.com/maps/documentation/urls/get-started): no key, no account); the site calls no Google API.

Each source's license, required attribution and what may be shown are in [docs/DATA_SOURCES.md](docs/DATA_SOURCES.md).

## License

The code is under the [MIT License](LICENSE). Data keeps its own licenses (ODbL, CDLA-Permissive-2.0, CC BY-SA), listed in [docs/DATA_SOURCES.md](docs/DATA_SOURCES.md).
