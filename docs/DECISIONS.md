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
