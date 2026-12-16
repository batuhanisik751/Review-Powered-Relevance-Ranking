# How good is the search?

This page records how the search is measured and what the numbers are. The numbers come from `engine eval run`; the commands are in the README's Evaluation section.

**Status (2026-12-15):** the tools, including Phase 5's experiment, tuning and latency commands, are built and tested. The 60 queries are written and frozen, and all 1,847 pooled places are graded; the dev results are not run yet, so there are no numbers yet. The dev results go here once every system's judged@10 is at least 0.9.

## Method

- **Queries:** 60 queries, written by someone who also worked on the search and reviewed and approved by the project owner (decisions 4.3 and F.12), 40 dev (for tuning in Phase 5) and 20 test (run once, at the end of Phase 5). Each is tagged with one or more intents: cuisine, attribute, vibe, dish, location, combined. The set is frozen by its SHA-256 in `eval/queries.lock`.
- **Systems:** the two 2025 rankers on today's data (`legacy_tfidf`; `legacy_minilm_location`, which uses the query's location or else the city center, decision 4.6), and `lexical`, `dense` and `hybrid` through the site's own search API.
- **Pooling:** each system's top 10 per query (decision 4.4). Systems added later add their own top 10, and only unlabeled places are asked about.
- **Labels:** every pooled place was graded automatically against one written rubric, `eval/RUBRIC.md` (decision F.13, replacing 4.1): 0 not relevant, 1 marginal, 2 relevant, 3 ideal. The grader saw only the query and the place's card, never which system found the place or at what rank. The owner chose this over grading by hand. The label tool never shows which system found a place or at what rank. It asks about every dev query's places before any test query's, because the refresh gate reads only dev labels.
- **Metrics:** nDCG@10 is the primary metric (gain 2^grade − 1, discount log2(rank + 1), ideal ranking from all of the query's labels). Secondary metrics are MRR@10, P@5, Recall@50 and judged@10 (the share of the top 10 that has a label), plus warm p50/p95 latency. Binary metrics count grade 2 or 3 as relevant. A query is left out of a metric that is undefined for it (nDCG when every label is 0; MRR and Recall when nothing is graded 2 or 3) rather than scored 0.
- **Uncertainty:** 95% percentile bootstrap over queries (10,000 resamples, seed 0). Comparisons between systems use a paired bootstrap on the same resampled queries, with a two-sided p-value.
- **Refresh gate:** `make refresh` builds a new index version without switching to it. It goes live only if its dev nDCG@10 (hybrid) is no more than 0.02 below the live version's, compared over the dev queries that can be scored under both versions. Each version's labels are read through its own alias map, and only dev labels are used.
  - The gate is skipped (and the version goes live) while there are no dev labels yet, or before the first live version exists.
  - It fails when labels exist but `eval/queries.yaml` isn't frozen, when no dev label matches the new version's places (for example after a source regenerated its IDs), or when the API answers with another version than the one asked for or hybrid falls back to keyword search.

## When the gate fails

`engine eval gate` prints, for both versions, nDCG@10, judged@10 (the share of the top 10 that has a label) and the number of orphan labels, and saves both runs to `eval/runs/gate/`.

- **The new version's judged@10 is low:** its top 10s hold places no one has graded, which count as not relevant. Pool and grade them against the waiting version, then run the gate again:
  1. `uv run engine eval pool --add-run eval/runs/gate/hybrid-gate-new-<stamp>-dev.json --index-version <new id>`
  2. `uv run engine eval label --index-version <new id>`
  3. `uv run engine eval gate --skip-build`, then `uv run engine index promote` if it passes.
- **Many orphan labels for the new version:** a source changed its IDs. `uv run engine eval check --index-version <new id>` lists them.
- **judged@10 is fine and nDCG@10 still dropped:** the new data ranks worse. Keep the live version and look at the worst queries in `engine eval run --split dev`.

## Results

None yet; see Status.

## Experiment log

One line per Phase 5 experiment (`engine eval experiment`, and `engine eval tune` for the weights), dev split only, newest result per experiment. nDCG@10 is shown with its 95% bootstrap interval; each variant's Δ is paired against the control.

- **The same data:** a variant on another embedding model runs on an experiment index version built from the live version's snapshots, so the model is the only difference. Each variant's labels are read through its own version's alias map.
- **Places no one graded (decision 5.4):** an unlabeled place counts as not relevant, which favors the systems that made the pool. So the 3 best variants of an experiment (its finalists) are checked: any with judged@10 under 0.9 has its new top-10 places pooled (`--pool-finalists`) and graded, and the experiment is run again before a winner is picked.
- **Weights:** one setting at a time from `config/weights.json`, kept only for a dev nDCG@10 gain of at least 0.01, at most 2 rounds. With 40 dev queries a smaller gain is likely noise. Each weight set's judged@10 is recorded, and the 3 best get the same labeling rule as experiment finalists.

<!-- experiments:start -->
_None yet._
<!-- experiments:end -->

## Frozen configuration

Pending: the weights, embedding model and settings chosen from the experiment log, written into `config/weights.json` and `config/models.json` at the end of Phase 5, with the reasons in docs/DECISIONS.md.

## Test results

Pending: the 20 test queries, run once with the frozen configuration (`engine eval run --split test --final`): every system's metrics with 95% intervals and the paired difference from the 2025 baseline (`legacy_minilm_location`). The result is published here whichever way it falls (decision 5.3). A second test run needs a reason, which its report prints.

## Latency

Budget (decision 5.2): warm p95 under 500 ms over 200 hybrid requests (`engine eval latency`), measured on a local production build in eval mode, which the command builds and starts (decision F.7). The deployed site can't be timed this way: it refuses the `mode` the check sends outside eval mode, and its login gate, daily budget and rate limit would stop 200 requests; `--base-url` with a server not in eval mode stops before timing. A local run leaves out the network between Vercel and Neon, so it times the search itself. Each request asks for 20 results, what the site asks for, sent explicitly so a change to the API's default can't change what is timed (decision C.12). Pending: it needs the dev queries (Phase 5). The wake-up, the first request after the free database has idled, is measured and reported apart, since the free tier suspends the database when idle.

**The wake-up**, measured 2026-12-10 on production (Vercel `iad1`; Neon `aws-us-east-1` at 0.25 CU) from the owner's Mac in Boston, on `/api/v1/health?db=1`, which runs one small query. Five rounds. Before each, Neon's API reported the compute suspended (it suspends about 5 minutes after the last query), and nothing else had used the site for at least 6 minutes. Each round sent one cold request, then three warm ones straight after:

| Request | Median | Worst |
|---|---|---|
| Cold (database asleep, site idle) | 3.68 s | 3.76 s |
| Warm (right after) | 187 ms | 210 ms |

The five cold requests took 3,432, 3,558, 3,678, 3,714 and 3,762 ms. Every request opened a new connection, so each time includes the network from Boston and a TLS handshake.

One more round, after the same idle wait, separated the two parts. `/api/v1/health` without the database answered in 2.6 s, so Vercel had to start the function too. `?db=1` straight after, with the function warm and the database still asleep, took 1.4 s, about 1.2 s over a warm request. So in that round most of the cold wait was the function starting, not the database waking. One round only: it shows the split, not its spread.

## Accessibility

The aim is WCAG 2.2 AA (decision 7.1). Three browser suites in `web/e2e` check part of it on every push (`make e2e`; CI's `e2e` job). They run against a production build and a made-up seed (`tests/fixtures/e2e_seed.json`), locally in the installed Google Chrome and in CI in Playwright's Chromium. The rest needs a person.

**axe** (`a11y.spec.ts`: axe-core 4.14.1, the WCAG 2.0, 2.1 and 2.2 A and AA rules) covers the home page, a results page, a not-covered page, a place page, How it works, About and a 404, each at 1280 px and 375 px. The suite fails on any serious or critical violation. Run 2026-12-09: none on all 14. axe catches missing names, roles, contrast and structure. It can't judge whether the order, wording or announcements make sense.

**Keyboard walkthrough** (`keyboard.spec.ts`, at 1280 px). Each step checks what has focus. Run 2026-12-09:

| Pressed | Focus |
|---|---|
| Tab, on `/` | the skip link, "Skip to results and content" |
| Enter | the main content |
| Tab | the search field |
| "pizza", Enter | the results page loads and focus moves to its main content; the test waits for the results map to load |
| Tab ×4 | the search field, Search, Use my location, then the first result's name (the map is beside the list but after it in the page's order, so none of its controls come first) |
| Enter | the place page, whose heading is that name |
| Tab ×8 | the map; its attribution toggle and three links (OpenFreeMap, © OpenMapTiles, OpenStreetMap); "Open this spot on OpenStreetMap"; the source's link; the footer's "Sources and licenses" |

Focus moved on every press and left the map after its own controls. The walkthrough found two bugs, fixed before this run. After a search or opening a place, focus stayed inside the page just left (Next keeps it, hidden, for going back), so the next Tab jumped to the footer; focus now moves to the new page's main content after each in-app navigation. And once the results map had loaded, its five controls came between the search and the first result; the map now follows the list in the page's order.

**Without JavaScript** (`smoke.spec.ts`): search, results, the next page of results and a place opened from a result work. Use my location, votes and the map need scripts and don't appear, nor does an empty map box.

**Screen reader (VoiceOver, 2026-12-15).** The owner did one pass in Safari with VoiceOver on the deployed site (the build of 9357084), by keyboard: searched "pizza", opened a result, went back, then went to the next page of results. After the search VoiceOver said a new page had loaded and read the status line ("Page 1 of 2 for “pizza”"); the place page read the restaurant's name; each vote button named its restaurant; going back made clear the results were showing again; and Next page read "Page 2 of 2 for “pizza”". Nothing was silent, confusing or read twice.

## Limits

- The grades come from one written rubric applied automatically, not from people, so they follow its literal rules: an asked-for attribute or vibe the card doesn't show caps the grade, and location is judged by address and distance. They measure "relevant by this rubric"; there is no inter-annotator agreement. Every system is graded the same way, so comparisons between systems and the refresh gate stay fair.
- The queries were written by someone who also worked on the search, not by an outside user, so they may lean toward searches it handles well. The 20 test queries were picked by a seeded random draw (`random.Random(20261215)`), not by hand, and none of the 60 was run against the search before the set was frozen.
- Recall@50 only counts the relevant places that some system put in its top 10. A relevant place that no system found stays unknown.
- Pool depth 10 means places that a system ranks 11th to 50th are usually unlabeled. That affects Recall@50 more than the top-10 metrics.
- The test split is untouched until the end of Phase 5, so these numbers will be dev numbers, used for tuning.
- Dense search uses an approximate (HNSW) index shared by every index version, and Postgres decides per query whether to use it. Measured 2026-12-09 on the local index with the live MiniLM version and an arctic-s experiment version both present, over 24 strings (the test fixture's queries and 12 category names), top 100 places from 300 chunks: Postgres answered every search by exact scan, so both models were compared exactly. With the index forced on, recall@100 against exact was 0.997 (MiniLM) and 0.995 (arctic-s), worst 0.97 and 0.95. So whether a run used the index moves under 0.5% of the dense top 100 on average.
- 40 dev queries can tell apart only large differences. Experiments are dev-only, and tuning on them overfits a little; the test split is the honest number.
