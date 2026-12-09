# Decisions

One row per decision, newest at the bottom of each phase. "Default" marks a choice that took the recommended option.

## Phase 0 (2026-12-08)

| # | Question | Answer | Notes |
|---|---|---|---|
| 0.A | Budget | **$0, no payment method on any account** | Every service used must have a free plan that stops at its limit instead of billing. |
| 0.B | Data path | **Open data:** Overture Maps Places + OpenStreetMap tags + Wikivoyage text | Follows from 0.A. The Yelp Places API is paid, and the Yelp Open Dataset's terms forbid public display. |
| 0.C | Repo visibility | **Public** | Needed for free GitHub Actions minutes. |
| 0.1 | Cities at launch | **Boston only** | Keeps the database well under Neon Free's 1 GB. |
| 0.2 | Where the code lives | **This repo.** Copy the current `main` to a new branch `course-project-2025`, then start from scratch on `main` | Done in Phase 1, task 1.0. |
| 0.2b | How `main` starts from scratch | **One new commit that removes the old files.** No force-push; history stays readable | The old code stays on `course-project-2025` and the other five branches. |
| 0.3 | Name | **Decide the site name in Phase 7.** The repo stays `Review-Powered-Relevance-Ranking` for now | Open data has no reviews at launch, so "Review-Powered" may not fit the site. |
| 0.4 | Credit for the 2025 team | **By name:** "Started as a 2025 course project by Agasti Mhatre, Praveen, Tanmay and Batuhan", linking the archive branch | Goes on the About page and in the README. |
| 0.5 | Which "endpoints" were broken | **The notebook ranking functions** | No other API code exists, so nothing more needs collecting. |
| 0.6 | Audience | **Portfolio first**, good enough for real Boston users | |
| 0.7 | Email Yelp for consent | **Skip** (default) | The open-data path doesn't need it. |
| 0.8 | OSM share-alike (ODbL) | **Keep the OSM tags, and publish the OSM-derived attribute data under ODbL** as a GitHub Release asset on each refresh, with OSM credit on the site | Overture's Places guide warns that joining its data to OSM may produce an ODbL derivative database. My reading, not legal advice. |
| 0.9 | How to get OSM data | **A Geofabrik Massachusetts extract, filtered locally**, not the public Overpass API | The Overpass wiki says use in websites and apps is "strongly discouraged" and points to Geofabrik extracts for bulk use. Technical default. |

## Phase 1 (2026-12-08)

| # | Question | Answer | Notes |
|---|---|---|---|
| 1.1 | Python environment manager | **uv** | Lockfile (`uv.lock`) committed. |
| 1.2 | License | **MIT** for the code | Data keeps its own licenses (see `DATA_SOURCES.md`). |
| 1.3 | Styling | **Tailwind** | Only the tool is set up now; the look is designed in Phase 7. |
| 1.4 | Local Postgres storage | **Named Docker volume**, image `pgvector/pgvector:0.8.7-pg16` on `127.0.0.1:5436` | Technical default. Docker keeps named volumes inside its VM disk, outside iCloud, so this replaces "volume under ~/.local/share". pgvector 1.0.0 images appeared on 2026-12-08 (Docker Hub); 0.8.7 (2026-11-12) is pinned for now, and Phase 8 matches whatever Neon runs. |
| 1.5 | Tool versions | create-next-app 16.5.1; gitleaks v8.30.1; `actions/checkout@v7`, `astral-sh/setup-uv@v10.4.2`, `actions/setup-node@v7` | Read 2026-12-08 from `create-next-app --version`, the GitHub releases API and each action's tags. setup-uv publishes no floating `v10` tag, so it is pinned to the full version. |
| 1.6 | Embedding column size | `vector(384)` | all-MiniLM-L6-v2 `config.json` `hidden_size` = 384, read 2026-12-08. Phase 2 changes it with a new migration if the model changes. |

## Phase 2 (2026-12-08)

| # | Question | Answer | Notes |
|---|---|---|---|
| 2.1 | Place categories at launch | **Food and drink** (restaurants, cafes, bars, bakeries and similar) (default) | Keeps the database small and the eval set labelable. |
| 2.2 | Wikivoyage text | **Yes, with credit** (default) | Shown excerpts stay CC BY-SA 4.0, are labeled as such and link to the article. |
| 2.3 | Embedding models | **all-MiniLM-L6-v2 plus one or two stronger small models** (default) | Each must have a transformers.js-compatible ONNX build. Phase 5 picks one using the eval. |
| 2.4 | Area | **The Boston bounding box** in `config/cities.json` (default) | Includes nearby parts of Cambridge, Somerville and Brookline. |
| 2.5 | Downloads | **Approved:** the Geofabrik Massachusetts extract (298 MB), Boston's rows of Overture Places 2026-11-18.0, the three embedding models (91 + 134 + 197 MB), the Boston pages from the Wikivoyage API, and the Python packages | Stored under `~/.local/share/review-powered-relevance-ranking/`, outside iCloud. |
| 2.6 | Contact in the Wikimedia User-Agent | **The project's GitHub URL** | Read from `WIKIMEDIA_CONTACT` in `.env`; no email is sent. |
| 2.7 | Embedding models | `minilm` (Xenova/all-MiniLM-L6-v2), `arctic-s` (Snowflake/snowflake-arctic-embed-s), `granite-small` (onnx-community/granite-embedding-small-english-r2-ONNX) | All Apache-2.0, 384 dimensions, with pinned revisions. Details are in `DATA_SOURCES.md` §7. |
| 2.8 | Which Overture rows to keep | **Drop `permanently_closed` rows and rows with `confidence` below 0.5**; keep rows with no `operating_status` | Technical default from the 2026-11-18.0 Boston food-and-drink rows (8,257): 544 are permanently closed, 1,088 have no status. Of the 7,713 others, 480 (6%) are below 0.5 and 6,505 of all rows are at 0.9 or above. Overture says confidence isn't calibrated across providers, so 0.5 only trims the tail. Change `MIN_CONFIDENCE` in `engine/sources/overture.py` to move it. |
| 2.9 | Which OSM objects count as food and drink | **Every `amenity` value in the OSM wiki's Sustenance section, plus `shop=` bakery, pastry, deli, confectionery and chocolate** | Technical default, listed with wiki links in `config/attributes.json`. The shops match Overture's bakery, dessert, deli and candy categories. `shop=coffee` and `shop=tea` sell beans and leaves, so they're out. Boston on the 2026-12-08 extract: 3,118 objects, 29 without a name. |
| 2.10 | OSM geometry | **Nodes, and ways placed at the mean of their corners**; multipolygon relations are skipped | Technical default. 14 of Boston's food and drink objects are relations; Overture covers places like these, so assembling multipolygons isn't worth it yet. |
| 2.11 | Merging the same place across sources | **Within 50 m, `token_set_ratio` ≥ 85 on normalized names, closest pair first; Overture > OSM > Wikivoyage** | Technical default from the plan. Names lose case, accents, punctuation, a leading "the" and a final "s" on words over 3 letters (possessives and plurals). On the 2026-12-08 snapshots: 7,233 Overture + 3,089 OSM + 362 Wikivoyage places become 8,009; 2,369 OSM and 306 Wikivoyage places merged, and all 245 Wikivoyage descriptions attached. 30 sampled merges whose names differ were all the same place. |
| 2.12 | Checking the pooling | **Granite's ONNX file also returns its own `sentence_embedding`; ours (CLS) matches it at cosine 1.000000, before normalizing** | Read 2026-12-08. That output is not normalized (norm about 17), so we normalize as `DATA_SOURCES.md` §7 says. MiniLM and arctic-s have no such output; the fixture test and a ranking test cover them. Downloads are anonymous (`token=False`). |
| 2.13 | Notice at the top of the OSM export | **"Data from OpenStreetMap, (c) OpenStreetMap contributors" with the copyright link, the ODbL 1.0 link, and the Database Contents License line** | Read 2026-12-08: openstreetmap.org/copyright asks you to credit OpenStreetMap, make clear the data is under the ODbL, and name and link the license when distributing data. The OSMF Attribution Guidelines (Databases) ask for the credit plus the ODbL text or a link in the data or a readme. The DbCL line is Open Data Commons' own "How to apply" text. The plan's earlier wording was not from these pages, so it was replaced. |
| 2.14 | Crediting text in search results | **Each chunk stores its source and source record** (migration 0003: `chunk.source_id`, `source_ref`, `position`) | Wikivoyage text is CC BY-SA and must link to its article. A description matched to a place by name isn't one of the place's source records, so without this its article would be lost. Each index version also records the snapshot folders it was built from, so the export and `engine inspect sample` read the same data. |
| 2.15 | Names that share only generic words | **When each name has distinctive words the other lacks, those words must also match (`partial_ratio` ≥ 80)**; generic words are the most frequent kind-of-place, food, legal-form, location and connector words in Boston's names (`GENERIC_WORDS` in `engine/ingest/merge.py`) | From the phase review: "Emmi Bakery and Cafe" had merged with "Sorelle Bakery and Café" (85.7) and taken its description. On the 2026-12-08 snapshots the rule removes that and 2 other wrong merges (Montecristo/Montenegro Mexican Grill, Simpli/Oda Bar and Bites), adds the right Oda pair, and gives up 4 true ones that differ only by number words or an abbreviation ("99"/"Ninety Nine", "Five"/"5", "Mt"/"Mount"). Result: 8,013 places; 2,365 OSM and 306 Wikivoyage places merged. Curly apostrophes (U+2018, U+02BC) now count as apostrophes. |
| 2.16 | Refresh safeguards | **A build is refused if any source has no places, or the new version has under 80% of the live version's places** (`--force` overrides); space from deleted versions is vacuumed before the size check; source fetch times change only when a version goes live | From the phase review. A renamed Overture category or an empty API answer would otherwise replace the live data quietly. The build lock is per session, so builds need a direct database connection, not a transaction-mode pooler (matters in Phase 8). |
| 2.17 | Known gaps, left for later | **Duplicates within one source stay separate**; **MiniLM and arctic-s pooling are only regression-checked** | 106 Overture pairs within 50 m have matching names (e.g. "Blank Street Coffee" twice, 25 m apart), plus 6 OSM node-and-outline pairs; merging only joins different sources. Search (Phase 3) should collapse them in results, or a later phase dedupes them in the merge. Granite's pooling was checked against its own output (2.12); the other two have no independent reference vector yet. |

## Phase 3 (2026-12-08)

| # | Question | Answer | Notes |
|---|---|---|---|
| 3.1 | Free search radius | **5 km** (default) | The 2025 project's free radius. Inside it, distance doesn't lower a place's score. |
| 3.2 | City edge | **The city box widened by the radius** (default) | Places just over the line (Cambridge, Somerville) can appear. |
| 3.3 | Where the query is embedded | **Server-side, in the search function** | Spike on a throwaway Vercel Hobby project (deleted after): the deploy worked; the traced function is about 167 MB uncompressed (model 87 MB, onnxruntime-node Linux x64 44 MB), under the 250 MB limit; the first request spent 477 ms loading the model and embedding, and warm embeds took 7.5–26 ms (p50 about 10 ms). Two fixes it needed: transformers.js loads onnxruntime-node through `createRequire`, which file tracing can't see, so the search route lists onnxruntime-node (Linux x64 binaries only) and onnxruntime-common's CommonJS build in `outputFileTracingIncludes`; and `web/.npmrc` sets `onnxruntime-node-install=skip`, because on Linux x64 its install script otherwise downloads the CUDA binaries from NuGet. Also learned: a project's first CLI deploy goes to production, and Vercel Authentication (Standard Protection) doesn't cover the production `*.vercel.app` alias, which answered unauthenticated requests. Phase 8 must account for that before the first production deploy. |
| 3.4 | Web packages | **`@huggingface/transformers` 4.3.2 and `pg` 8.23.1** (default) | The query is embedded from the same ONNX file Python indexes with (`dtype: "fp32"`). `embedQuery` runs the pipeline's steps itself so truncation stops at `max_tokens` (256), like the Python side; the tokenizer's own limit is 512, and its `model_max_length` can't be overridden. pg talks plain TCP to local Docker and Neon. Model files are copied or downloaded by `npm run fetch-model` and checked against the sha256 values in `config/models.json`. |
| 3.5 | Place names outside the supported city | **Natural Earth populated places** (default) | Public domain, no credit needed. Used only to answer "pizza in san francisco" with "we cover Boston". Very small towns aren't in it and stay part of the search text. |
| 3.6 | 2025 TF-IDF baseline | **scikit-learn only** (default), dev dependency | The same `TfidfVectorizer` as 2025. The NLTK pre-tokenizing step is skipped and listed as a deviation in `engine/legacy.py`. |
