# Review-Powered Relevance Ranking

A free, public place-search website for Boston. Type what you want in plain words ("quiet cafe with wifi for studying", "vegan burger near Fenway") and get ranked places, with the reason each one matched. Every result shows its source, and a "How good is it?" page reports the search quality measured against human-labeled queries.

**Status:** being rebuilt from scratch, Phase 3 of 9 (search engine and API). Every decision is logged in [docs/DECISIONS.md](docs/DECISIONS.md).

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
make refresh # download Boston's data, build a new index, gate it on the eval, switch it live, write the OSM export
make sample  # 10 random places next to the source records they came from (SEED=n for others)
make label   # grade pooled search results for the eval (resumable; see Evaluation)
make test    # Python and web tests
make web     # Next.js dev server on :3000 (search API below; GET /api/v1/health returns {"status":"ok"})
make down    # stop Postgres
```

Other targets: `make setup` (install everything), `make lint`, `make secrets` (gitleaks over the full git history) and `make help`.

`make refresh` downloads about 400 MB the first time (the Massachusetts OpenStreetMap extract and the MiniLM model) into `data/`, then only what changed; after that a refresh takes about a minute. Fetching Wikivoyage needs `WIKIMEDIA_CONTACT` in `.env` (see `.env.example`). The other models in `config/models.json` download with `uv run engine models fetch --all`; tests that need a model skip until it is there.

### The data pipeline

1. `engine fetch --city boston` saves a dated raw snapshot of each source under `data/raw/<source>/boston/`.
2. `engine index build --city boston` merges the same place across sources (within 50 m, with matching names), writes a short profile per place, splits longer text to fit the model, embeds it and loads a new index version. The new version replaces the live one in a single transaction, and only once it is complete and the database stays under 700 MB. A failed build leaves the live version as it was. A build is also refused if a source has no places or the place count drops by more than 20% (`--force` overrides, after you check the snapshots). `make refresh` builds with `--no-switch`, so the finished version waits; `engine eval gate` compares it with the live one, and `make refresh` runs `engine index promote` only if the gate passed (see Evaluation). Promote itself checks no metrics: run by hand, it switches the newest finished version live without the gate. A version a crashed build left behind is never promoted.
3. `engine export osm-attributes` writes the OpenStreetMap records behind the live index to `data/exports/` as a CSV under the ODbL, as OpenStreetMap's license asks of derived databases.
4. `engine gazetteer build` writes `config/gazetteer.json`, the place names the query parser knows: Boston's neighborhoods and squares with their location (from the OpenStreetMap extract that `engine fetch` downloads) and the Wikivoyage district names, nearby towns (from the places' addresses), plus places outside the covered cities (Natural Earth), so "pizza in san francisco" gets "we cover Boston" instead of wrong results.

The 2025 course project's two rankers run on the live index as baselines: `uv run engine legacy --method tfidf --q "cafe with great lattes"`, or `--method minilm-location` with `--lat` and `--lon`. How they differ from the 2025 notebook is listed in `engine/legacy.py`.

## Evaluation

The ranking is measured against human relevance labels, not guessed. The method, the numbers and their limits are in [docs/EVAL.md](docs/EVAL.md).

1. **Queries:** `eval/queries.yaml` holds 60 queries (40 dev for tuning, 20 test used once at the end), each tagged with intents. `uv run engine eval queries check` lists problems and counts per intent; `uv run engine eval queries freeze` records the file's hash in `eval/queries.lock`, after which an edit is refused until it is frozen again.
2. **Pool:** `uv run engine eval pool` runs the five systems on every query and adds each one's top 10 to `eval/pool.tsv`. It prints no metrics. The systems are the two 2025 rankers (`legacy_tfidf`, `legacy_minilm_location`) plus `lexical`, `dense` and `hybrid` through the real search API.
3. **Labels:** `make label` shows one pooled place at a time (name, categories, attributes, a text snippet and an OpenStreetMap link, never which system found it or where it ranked). Press 0 not relevant, 1 marginal, 2 relevant, 3 ideal; `s` skips, `b` goes back, `q` or Ctrl-C quits. Every grade is saved to `eval/qrels/qrels.tsv` as you press it, and the next session resumes where you stopped. `uv run engine eval check` shows what's left.
4. **Run and report:** `uv run engine eval run --systems legacy_tfidf,legacy_minilm_location,lexical,dense,hybrid --split dev` saves runs to `eval/runs/` and writes `eval/reports/<date>-dev.md`: nDCG@10, MRR@10, P@5, Recall@50 and judged@10 with 95% bootstrap intervals, warm latency, nDCG@10 per intent, and the five worst queries. The test split needs `--final`.
5. **After a failed gate:** `engine eval gate` prints both versions' nDCG@10, judged@10 and orphan labels, and saves its runs to `eval/runs/gate/`. A low judged@10 for the new version means its new places are unlabeled: pool them with `uv run engine eval pool --add-run <the gate's new-version run> --index-version <id>`, grade them with `uv run engine eval label --index-version <id>` (the gate prints both commands), then run the gate again. The details are in docs/EVAL.md.

6. **Experiments (Phase 5):** each file in `eval/experiments/` asks one question on the dev split, and its first variant is the control. After the dev labels are in, the order is:
   1. **Models:** after `uv run engine db migrate` (which adds the experiment status), `uv run engine index build --city boston --model arctic-s --experiment` builds an experiment version from the live version's snapshots. It is never promoted, and it leaves the live version and a version waiting for promote alone; `npm run fetch-model arctic-s` (in `web`) gives the site the model. Then `uv run engine eval experiment eval/experiments/5.1-models.yaml`.
   2. **Chunks and fusion:** `uv run engine eval experiment eval/experiments/5.2-chunks.yaml`, then `5.3-fusion.yaml`.
   3. **Places no one graded:** an experiment prints its 3 finalists, and any whose judged@10 is under 0.9. Run it again with `--pool-finalists`, grade the new pairs (`make label`), then run it once more.
   4. **Weights:** put the winners so far in `eval/experiments/5.4-weights.yaml` (its `model:` and `fixed:`), then `uv run engine eval tune eval/experiments/5.4-weights.yaml`. It changes one setting at a time, keeps a change only if dev nDCG@10 rises by at least 0.01, saves every weight set's run, and writes `5.4-weights.result.json` with each one's nDCG@10 and judged@10. It never writes `config/weights.json`. As with experiments, if any of the 3 best weight sets has judged@10 under 0.9, run it again with `--pool-finalists`, grade, and run it once more.
   5. **Freeze:** copy the winning settings into `config/weights.json` (and the model into `config/models.json`, then rebuild the live index), recapture `tests/fixtures/search_ranking.json` (see `tests/fixtures/README.md`), and record the choices in `docs/DECISIONS.md`.
   6. **Latency:** `uv run engine eval latency` times 200 warm hybrid searches over the dev queries and exits 1 when p95 is over 500 ms (`--requests`, `--budget-ms`). `--base-url` times another server, such as the deployed site.
   7. **Test split, once:** `uv run engine eval run --systems legacy_tfidf,legacy_minilm_location,lexical,dense,hybrid --split test --final`. A second test run is refused unless it gives a reason, `--again "<reason>"`, which the report prints.
   8. `uv run engine index drop-experiments` deletes the experiment versions.

   Every experiment writes its runs to `eval/runs/experiments/<id>/` and one line in docs/EVAL.md's experiment log, replacing that experiment's earlier line.

The API systems run on a production build served on 127.0.0.1:3241 with `EVAL_MODE=1`, which the commands start and stop themselves (`--base-url` uses a server you started). Only in that mode does the search API also take `mode` (`lexical`, `dense` or `hybrid`), `weights` (JSON, overriding `config/weights.json`) and `indexVersion` (a live, building or experiment version id). Each answer says which version and which embedding model (`embedModel`) served it, and the query is embedded with that version's own model.

Labels and runs hold place keys (`overture:<id>`, `osm:node/<id>`), never database row ids. A label still counts after a refresh merges its place under another source's key; labels whose place is gone are reported as orphans.

## Search API

`GET /api/v1/search` searches the live index. The web app embeds the query with the same model and revision as the index (checked by a test against vectors the Python side writes).

| Parameter | |
|---|---|
| `q` | Required. The search, in plain words; up to 1,000 characters, of which the first 300 are used. A trailing "in/near/around/at &lt;place&gt;" picks the city, or searches around a neighborhood or square ("pizza in the north end"); "near me" asks for the location, and words like vegan, wifi or patio count as wanted attributes. |
| `city` | Optional. A city slug from `config/cities.json` (now only `boston`), in any case. |
| `lat`, `lon` | Optional, together. The user's location in decimal degrees: places past 5 km from it rank lower. A neighborhood named in `q` takes its place. |
| `limit` | Optional. 1 to 50 results, default 10. |

```bash
curl "http://localhost:3000/api/v1/search?q=vegan+burger&lat=42.3588&lon=-71.0578&limit=5"
```

A 200 response has:

- `query`: the text that was matched, the city used, the neighborhood or square searched around (`area`, or null), the attributes asked for and whether "near me" was said
- `results`: each place's `key`, `name`, `categories`, `address`, `lat`, `lon` and `sources`, its `score` and `scoreParts` (relevance, distance, rating, attributes, each 0 to 1), `distanceKm` (from the named area's center, else from the location; null with neither), and up to two `evidence` snippets with `highlights` (start and end offsets into the snippet's text)
- `reason`, when there are no results: `empty_query`, `unsupported_place` (with `unsupportedPlace`) or `no_matches`
- `notices`: `lexical_only` (keyword matching only: embedding the query or the vector search failed, or the index was built with another model), `location_needed` ("near me" with no location) or `location_outside_city` (the location is outside every covered city, so the default city was searched)
- `indexVersion`, `dataAsOf` (newest record date per source) and `supportedCities` (each city's `slug` and `name`)

Errors are JSON: 400 `{"error": "bad_request", "detail": ...}` for a missing or too-long `q`, half a location, a non-number, a latitude outside -90..90 or longitude outside -180..180, an unknown city or a limit outside 1..50; 503 `{"error": "index_not_ready"}` before the first index build; 500 `{"error": "internal"}`. Responses are not cached (`Cache-Control: no-store`).

The query is embedded on the server with the model files in `web/models`, which `npm run fetch-model` copies from `data/models` (or `DATA_DIR`) or downloads, checked against `config/models.json`; set `MODEL_DIR` to keep them elsewhere. Full-text matching uses the first 16 distinct words that aren't stopwords.

**Attribution:** evidence text from Wikivoyage comes with `attribution` (the article URL, its license, CC BY-SA 4.0, and `licenseUrl`), which must be shown with the text. Place data is from Overture Maps and OpenStreetMap; see [docs/DATA_SOURCES.md](docs/DATA_SOURCES.md).

If the repo sits in an iCloud-synced folder (`~/Desktop` or `~/Documents`), `scripts/local_storage.sh` keeps `.venv`, `data/` and the Next.js build folder out of iCloud. The Makefile runs it for you.

## Continuous integration

Every push and pull request runs [.github/workflows/ci.yml](.github/workflows/ci.yml):

- **python:** ruff, then the migrations and pytest against a pgvector Postgres service container
- **web:** ESLint, type check, Vitest (against a seeded test database in a pgvector service container, with the embedding model) and a production build
- **secrets:** gitleaks over the whole git history

## License

The code is under the [MIT License](LICENSE). Data keeps its own licenses (ODbL, CDLA-Permissive-2.0, CC BY-SA), listed in [docs/DATA_SOURCES.md](docs/DATA_SOURCES.md).
