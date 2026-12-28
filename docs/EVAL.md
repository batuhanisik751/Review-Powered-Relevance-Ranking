# How good is the search?

This page records how the search is measured and what the numbers are. The numbers come from `engine eval run`; the commands are in the README's Evaluation section.

**Status (2026-12-16):** Phase 5 is done. Every experiment kept the starting configuration, so `config/weights.json` and `config/models.json` are unchanged (decision F.14), and the 20 test queries were run once with it (Test results, below). 2,104 pooled places are graded: the first pool's 1,847, plus 257 that experiment finalists brought into their top 10 (decision 5.4). On 2026-12-27, 30 more were graded for the refresh gate (Limits, below), so 2,134 are graded now; the results below are from before that.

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

Dev split, 40 queries, used for tuning, so these read a little high; the honest number is the test split below. From `eval/reports/2026-12-16-140159-dev.md`, final configuration, every grade in:

| System | nDCG@10 | MRR@10 | P@5 | Recall@50 | judged@10 | p50 ms | p95 ms |
|---|---|---|---|---|---|---|---|
| legacy_tfidf | 0.536 (0.445–0.626) | 0.652 (0.542–0.757) | 0.515 (0.410–0.620) | 0.579 (0.491–0.665) | 1.000 (1.000–1.000) | — | — |
| legacy_minilm_location | 0.492 (0.396–0.589) | 0.605 (0.466–0.737) | 0.485 (0.365–0.605) | 0.421 (0.352–0.491) | 1.000 (1.000–1.000) | — | — |
| lexical | 0.614 (0.519–0.707) | 0.723 (0.611–0.831) | 0.580 (0.470–0.690) | 0.541 (0.457–0.624) | 1.000 (1.000–1.000) | 14 | 30 |
| dense | 0.655 (0.577–0.732) | 0.739 (0.624–0.846) | 0.590 (0.480–0.700) | 0.642 (0.562–0.719) | 1.000 (1.000–1.000) | 16 | 23 |
| hybrid | 0.706 (0.623–0.786) | 0.780 (0.674–0.875) | 0.620 (0.510–0.725) | 0.771 (0.712–0.827) | 1.000 (1.000–1.000) | 15 | 27 |

nDCG@10 leaves out queries whose labels are all 0; MRR@10 and Recall@50 leave out queries with nothing graded 2 or 3.

## Experiment log

One line per Phase 5 experiment (`engine eval experiment`, and `engine eval tune` for the weights), dev split only, newest result per experiment. nDCG@10 is shown with its 95% bootstrap interval; each variant's Δ is paired against the control.

- **The same data:** a variant on another embedding model runs on an experiment index version built from the live version's snapshots, so the model is the only difference. Each variant's labels are read through its own version's alias map.
- **Places no one graded (decision 5.4):** an unlabeled place counts as not relevant, which favors the systems that made the pool. So the 3 best variants of an experiment (its finalists) are checked: any with judged@10 under 0.9 has its new top-10 places pooled (`--pool-finalists`) and graded, and the experiment is run again before a winner is picked.
- **Weights:** one setting at a time from `config/weights.json`, kept only for a dev nDCG@10 gain of at least 0.01, at most 2 rounds. With 40 dev queries a smaller gain is likely noise. Each weight set's judged@10 is recorded, and the 3 best get the same labeling rule as experiment finalists.

<!-- experiments:start -->
- **5.1-models** (Task 5.1, 2026-12-16, git 1dfffc0+dirty, 40 dev queries): Does arctic-s find better places than MiniLM, dense retrieval only? nDCG@10 with 95% CI, control first: minilm 0.658 [0.581, 0.734]; arctic-s 0.749 [0.677, 0.816] (Δ +0.090 [+0.032, +0.144], p 0.00). Finalists: arctic-s, minilm; judged@10 under 0.9: none.
- **5.2-chunks** (Task 5.2, 2026-12-16, git 1dfffc0+dirty, 40 dev queries): Does the mean of a place's best three chunks beat its best chunk alone? nDCG@10 with 95% CI, control first: best 0.655 [0.577, 0.732]; mean3 0.651 [0.570, 0.730] (Δ -0.004 [-0.015, +0.006], p 0.40). Finalists: best, mean3; judged@10 under 0.9: none.
- **5.3-fusion** (Task 5.3, 2026-12-16, git 1dfffc0+dirty, 40 dev queries): Which RRF k works best, and does fusion beat either list alone? nDCG@10 with 95% CI, control first: k60 0.706 [0.623, 0.786]; k30 0.704 [0.623, 0.781] (Δ -0.001 [-0.013, +0.011], p 0.79); k10 0.682 [0.604, 0.760] (Δ -0.023 [-0.054, +0.006], p 0.13); lexical-only 0.614 [0.519, 0.707] (Δ -0.091 [-0.147, -0.037], p 0.00); dense-only 0.655 [0.577, 0.732] (Δ -0.050 [-0.114, +0.019], p 0.14). Finalists: k60, k30, k10; judged@10 under 0.9: none.
- **5.4-weights** (Task 5.4, 2026-12-16, git 1dfffc0+dirty, 40 dev queries): Which weights rank best on dev, one setting at a time? hybrid nDCG@10 0.706 at the start → 0.706 (Δ +0.000 [+0.000, +0.000], p 1.00); changed: none. Kept only gains of at least 0.01; not in config/weights.json until the freeze.
- **5.1b-hybrid-models** (Task 5.1, 2026-12-16, git 1dfffc0+dirty, 40 dev queries): Does arctic-s also beat MiniLM in the full hybrid search? nDCG@10 with 95% CI, control first: minilm 0.706 [0.623, 0.786]; arctic-s 0.723 [0.640, 0.805] (Δ +0.018 [-0.027, +0.063], p 0.44). Finalists: arctic-s, minilm; judged@10 under 0.9: none.
<!-- experiments:end -->

## Frozen configuration

Frozen 2026-12-16 (decision F.14): **the starting configuration, unchanged.** MiniLM (`minilm`, the default in `config/models.json`); a place's dense score is its best chunk; reciprocal rank fusion with k = 60; and the weights in `config/weights.json` as they were (decisions 3.1 and 3.7).

- **Model:** arctic-s beat MiniLM in dense search alone (5.1, +0.090), but in the full hybrid search (5.1b), measured the same way after grading its new places, it gained only +0.018 [-0.027, +0.063] (p 0.44), not a clear gain, while it would make the search function about 208 MiB instead of 167 (of 250) and need a rebuild of the live index.
- **Chunks, fusion, weights:** no variant beat the control (5.2, 5.3), and no weight change gained the 0.01 the search requires (5.4; the best was +0.006).
- **Cross-encoder re-ranking (Task 5.5):** not tried; it needs a download and a throwaway Hobby deploy, which the owner declined for now (decision 5.6).

## Test results

The 20 test queries, run once (2026-12-16) with the frozen configuration, `engine eval run --split test --final`; the report is `eval/reports/2026-12-16-140242-test.md`. Published whichever way it fell (decision 5.3); a second run would need a reason, which its report prints.

| System | nDCG@10 | MRR@10 | P@5 | Recall@50 | judged@10 | p50 ms | p95 ms |
|---|---|---|---|---|---|---|---|
| legacy_tfidf | 0.681 (0.548–0.809) | 0.747 (0.582–0.896) | 0.630 (0.470–0.780) | 0.701 (0.572–0.821) | 1.000 (1.000–1.000) | — | — |
| legacy_minilm_location | 0.679 (0.574–0.782) | 0.863 (0.725–0.975) | 0.690 (0.540–0.840) | 0.552 (0.447–0.655) | 1.000 (1.000–1.000) | — | — |
| lexical | 0.726 (0.602–0.841) | 0.842 (0.708–0.950) | 0.710 (0.540–0.870) | 0.595 (0.490–0.698) | 1.000 (1.000–1.000) | 15 | 32 |
| dense | 0.737 (0.632–0.833) | 0.900 (0.775–1.000) | 0.730 (0.590–0.850) | 0.776 (0.678–0.865) | 1.000 (1.000–1.000) | 16 | 27 |
| hybrid | 0.772 (0.665–0.874) | 0.877 (0.758–0.975) | 0.750 (0.600–0.890) | 0.878 (0.788–0.946) | 1.000 (1.000–1.000) | 18 | 28 |

**bostonbites (hybrid) against the 2025 baseline (`legacy_minilm_location`):** nDCG@10 delta +0.093 (95% CI +0.005 to +0.183), p = 0.040, paired bootstrap over 20 queries. The gain is real at the usual 0.05 level, but its interval nearly reaches zero: with 20 queries, how large it is stays uncertain.

nDCG@10 by intent (hybrid isn't best everywhere; groups of 2 to 5 queries are small):

| Intent | n | legacy_tfidf | legacy_minilm_location | lexical | dense | hybrid |
|---|---|---|---|---|---|---|
| cuisine | 11 | 0.676 | 0.674 | 0.771 | 0.802 | 0.813 |
| attribute | 8 | 0.638 | 0.528 | 0.615 | 0.616 | 0.708 |
| vibe | 2 | 0.565 | 0.891 | 0.551 | 0.837 | 0.702 |
| dish | 5 | 0.682 | 0.728 | 0.763 | 0.651 | 0.745 |
| location | 5 | 0.395 | 0.564 | 0.758 | 0.613 | 0.737 |
| combined | 2 | 0.328 | 0.469 | 0.536 | 0.283 | 0.534 |

## Latency

Budget (decision 5.2): warm p95 under 500 ms over 200 hybrid requests (`engine eval latency`), measured on a local production build in eval mode, which the command builds and starts (decision F.7). The deployed site can't be timed this way: it refuses the `mode` the check sends outside eval mode, and its login gate, daily budget and rate limit would stop 200 requests; `--base-url` with a server not in eval mode stops before timing. A local run leaves out the network between Vercel and Neon, so it times the search itself. Each request asks for 20 results, what the site asks for, sent explicitly so a change to the API's default can't change what is timed (decision C.12). Measured 2026-12-16: p50 16 ms, p95 32 ms, p99 38 ms over 200 requests (the 40 dev queries, after one warm-up pass), well within the budget. The wake-up, the first request after the free database has idled, is measured and reported apart, since the free tier suspends the database when idle.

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
- The test split was run once, after the configuration was frozen. The dev numbers were used for tuning and read a little high.
- The 257 places that experiment finalists added were graded the same way, with the same rubric, after the experiment that found them (decision 5.4); the experiment was then run again, and every finalist's top 10 was at least 99% graded.
- On 2026-12-24 the gate refused the first refresh with Overture's 2026-12-16.0 release (dev nDCG@10 0.706 live, 0.566 new; judged@10 0.997 and 0.767). It had brought in about 2,300 places that only Foursquare lists, which are now left out (decision F.38). The 30 other places new to the dev queries' top 10s were graded on 2026-12-27 with the same rubric, blind, from cards mixed with 30 that already had grades: 27 of those 30 got the same grade again, and the other 3 were one apart.
- Dense search uses an approximate (HNSW) index shared by every index version, and Postgres decides per query whether to use it. Measured 2026-12-09 on the local index with the live MiniLM version and an arctic-s experiment version both present, over 24 strings (the test fixture's queries and 12 category names), top 100 places from 300 chunks: Postgres answered every search by exact scan, so both models were compared exactly. With the index forced on, recall@100 against exact was 0.997 (MiniLM) and 0.995 (arctic-s), worst 0.97 and 0.95. So whether a run used the index moves under 0.5% of the dense top 100 on average.
- 40 dev queries can tell apart only large differences. Experiments are dev-only, and tuning on them overfits a little; the test split is the honest number.
