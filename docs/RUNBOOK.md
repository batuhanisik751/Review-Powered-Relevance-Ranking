# Runbook

How bostonbites runs in production: a Neon Free database, the site on Vercel Hobby, and two GitHub Actions workflows (the monthly refresh, and the hourly health check). Everything here is free and no account has a payment method; if any screen asks for a card, stop.

Secrets never go into chat, issues, commits or logs. They live in three places only: the Neon console, Vercel's environment variables and GitHub's repository secrets, plus the git-ignored files `.env.neon` and `.env.deploy` on the owner's Mac.

## First setup: the database

The database is a Neon project in the owner's existing org, on the Free plan (decision 8.4), in AWS US East (N. Virginia), next to Vercel's functions in Washington, D.C. (decision 8.7).

1. **Create the project.** In the Neon console, choose New project:
   - name `bostonbites`;
   - Postgres 16, the version the local database and CI use;
   - region AWS US East (N. Virginia), `aws-us-east-1`.
2. **The owner's connection string.** On the project's dashboard, choose Connect:
   - role `neondb_owner`, database `neondb`;
   - **connection pooling off.** The host must not contain `-pooler`, because a build holds a session-level lock (decision 2.16).

   Copy the string, then open `.env.neon` in the repo root and add one line: `DATABASE_URL=` followed by the string. The file already holds `WIKIMEDIA_CONTACT`; `DATA_DIR` defaults to `./data`, as locally.
3. **The site's role, made with SQL.** Don't use the console's Roles page or the API. Neon puts roles made there into `neon_superuser`, which can read and write every table; `engine db grant-site` refuses such a role. In the console's SQL Editor (database `neondb`), run:

   ```sql
   CREATE ROLE bostonbites_site WITH NOLOGIN PASSWORD '<a throwaway value>';
   ```

   It can't log in yet. Neon resets only a role that already has a password, and the SQL Editor keeps this one in its history, so make it a throwaway: the output of `openssl rand -hex 16` in your own terminal, kept nowhere. The real password comes from Neon's reset when the site is connected to Vercel (Connecting to Vercel, step 2; see Setting a role's password).
4. **Tables, grants and the first load.** These need no secrets typed:

   ```bash
   ENV_FILE=.env.neon uv run engine db migrate
   ENV_FILE=.env.neon uv run engine db grant-site bostonbites_site
   ENV_FILE=.env.neon make refresh-remote
   ENV_FILE=.env.neon uv run engine db size
   ```

   - `grant-site` lets the role read every table (and any a later migration adds), add votes, add visitor ratings (`place_rating`, decision F.25), count the day's searches (`search_budget`, Phase 9) and nothing else, with a 3 s statement timeout. It takes back any other write right given to the role directly, and refuses the role if it still has one some other way (through another role, or PUBLIC) or owns a table.
   - `refresh-remote` runs migrations, fetches the sources, builds a version, gates it, switches it live and exports the OSM data. Until the eval queries are frozen, the gate prints "gate skipped".
   - The database must stay under 700 MB.

**Status:** the project and the site's role were made on 2026-12-09 (steps 1 and 3). First load on 2026-12-10 with `make refresh-remote`: about 2 minutes, 8,013 places, index version 1 live, 49 MB during the build and 52 MB at rest; the gate was skipped because the eval queries aren't frozen yet.

## First setup: the site on Vercel

The site is the Vercel project `bostonbites` on the Hobby plan. It was gated behind Vercel login until launch (decisions 8.2 and 8.8) and has been public since 2026-12-17 (decision F.18): Vercel Authentication is on Standard Protection, so https://bostonbites.vercel.app answers everyone while each deployment's own URL still asks for the login, and the repository variable `SITE_GATED` is `false`.

1. **The project.** `vercel project add bostonbites` creates it without deploying. Its settings, made through `vercel api` on 2026-12-10:
   - Root Directory `web`, with files outside it readable (the site reads `../config/models.json`);
   - framework Next.js, Node 22 (as `web/.nvmrc` and CI);
   - Vercel Authentication on **All Deployments**, production included;
   - one firewall rate-limit rule, answered with 429: at first `/search`, `/api/v1/search` and `/api/v1/feedback`, 100 requests per 60 s per IP; from Phase 9 every path but the static files (see The firewall rule).
2. **The site role's password.** Let Neon make it (see Setting a role's password): in Neon's console, the branch's **Roles** page → `bostonbites_site` → **Reset password**, or `neon roles reset-password bostonbites_site` with Neon's CLI. Keep it in your password manager. Then run `ALTER ROLE bostonbites_site LOGIN;` in the SQL Editor, and `ENV_FILE=.env.neon uv run engine db grant-site bostonbites_site` from the repo folder, which stops if the role is in `neon_superuser`.
3. **Environment variables** (Vercel → the project → **Environment Variables** in the sidebar), each with Type **Secret**, so the value can't be read back (Vercel's docs, updated 2026-08-28, renamed Sensitive to Secret):
   - `DATABASE_URL`, for Production and Preview: `postgresql://bostonbites_site:<the password>@<pooled host>/neondb?sslmode=verify-full`. The pooled host is the endpoint's host with `-pooler` after its first part (Neon's Connect dialog shows it with pooling on). `verify-full` checks Neon's certificate and stops a warning from `pg`.
   - `FEEDBACK_SECRET`, for **Production only**, so previews can't record votes: the output of `openssl rand -hex 32`.
4. **The bypass secret for automated tests.** Vercel → the project → Settings → Deployment Protection → Protection Bypass for Automation: add a secret. Put it in `.env.deploy` after `VERCEL_AUTOMATION_BYPASS_SECRET=`, and in GitHub with `gh secret set VERCEL_AUTOMATION_BYPASS_SECRET`, which asks for the value.
5. **Git.** Connect the GitHub repository last, once steps 2–4 are done, so the first build already has its settings. Done on 2026-12-10 with `vercel git connect <repo URL> --cwd <a scratch folder holding .vercel/project.json>`, which links without adding a `.vercel` folder to the repository; the production branch is `main`, and connecting deployed nothing.
6. **The first build.** A new project's first deployment is always production, whatever the branch (Vercel's docs), so the first push of `phase-8` on 2026-12-10 went to production, behind the gate. To check a deployment: without the bypass secret, `/` must answer 302 to Vercel's login; with the `x-vercel-protection-bypass` header, `/api/v1/health?db=1` must answer 200 with the live `indexVersion`, and a search must return places. A vote with a made-up token must get 422.

Neon's pooler accepts a client's `statement_timeout` startup setting but ignores it (measured 2026-12-10: `show statement_timeout` gave 0 through the pooler). The site's 3 s limit therefore comes from the role itself (`engine db grant-site`), which Postgres applies when the pooler logs in as `bostonbites_site`. The vector query alone sets a longer limit, 8 s, with `SET LOCAL` inside its own transaction (decision 9.5): the first vector query on a Neon compute that just woke reads the index from storage, which takes nearly 3 s.

## Deploying

Code reaches production one way: a pull request merged into `main` (decision 8.3). No Vercel token is stored anywhere.

1. **Open a pull request.** CI runs the site checks, the Python tests, the browser suites and the secrets scan. Vercel builds a preview of the branch behind the same login gate. The preview reads the live database as `bostonbites_site`, but it has no `FEEDBACK_SECRET`, so a vote there gets 503 `feedback_off`.
2. **A change with a migration** needs it applied before the merge, because Vercel's build only fetches the model and runs `next build` (`web/vercel.json`): `ENV_FILE=.env.neon uv run engine db migrate`. The live code must still work on the migrated schema until the merge lands. Merge before the next monthly refresh: `engine db migrate` refuses a database with a migration its own code doesn't have, so a refresh from `main` in between stops at its first step (the live data stays as it was). For the same reason a merge taken back later keeps its migration file.
3. **Merge** when CI is green. Vercel builds `main` and makes it production at https://bostonbites.vercel.app.
4. **Check it** from the repo folder: `make e2e-deployed E2E_BASE_URL=https://bostonbites.vercel.app` runs the smoke, accessibility and keyboard suites against production, with the bypass secret from `.env.deploy`. And `/` without the secret must still answer 302 to Vercel's login until launch. The health check (below) checks the gate, the site and the database every hour.

**First deploy from `main`, 2026-12-11.** Merging pull request #3 made `f60da88` production. Without the secret, `/`, `/search?q=pizza` and `/api/v1/health` answered 302 to Vercel's login. With it, `make e2e-deployed E2E_BASE_URL=https://bostonbites.vercel.app` passed 25 tests (17 skipped, the local-only ones), and the run's log held no copy of the secret. The largest function was 126 MB, under the 250 MB limit.

## The monthly refresh

`.github/workflows/refresh.yml` runs at 09:23 UTC on the 25th of each month, about a week after Overture's mid-month release, and by hand from the Actions tab (Run workflow). It does what `make refresh-remote` does: migrate, fetch every source, build a new index version beside the live one, gate it on the eval, switch to it, export the OSM-derived data, and publish that CSV as the release `data-<date>` with the OpenStreetMap credit and the ODbL as its notes (decision 0.8). Any failed step stops the run, and the live version stays as it was.

- **Its secret.** `NEON_WRITER_URL` is the owner's direct connection string (no `-pooler`; a build holds a session lock). Set it once from the repo folder, without the value appearing anywhere: `printf %s "$(sed -n 's/^DATABASE_URL=//p' .env.neon)" | gh secret set NEON_WRITER_URL`. Only the five steps that use the database get it.
- **Its actions** are pinned by commit and the checkout keeps no token, because the job holds that password.

**Dry run, 2026-12-10.** A temporary push trigger ran it once on `phase-8`: 7 minutes in all, about 5 of them fetching. It built version 2 (8,013 places, 8,258 chunks), skipped the gate because the eval queries aren't frozen, made version 2 live and kept version 1 retired, and published `data-2026-12-10` (one CSV, 1.4 MB). The database was 89 MB during the build and 90 MB at rest with both versions.

**First run on `main`, 2026-12-11.** The first try ([run 48852996432](../../../actions/runs/48852996432)) stopped at its first request: Overture's catalog answered GitHub's runner with a 429. Nothing after the fetch ran, so version 2 stayed live. Pull request #4 made every source request try again (see When it fails), and the second try ([run 48856826712](../../../actions/runs/48856826712), `bfab5e8`) was green in 6 minutes. It built version 3 (8,013 places, 8,258 chunks; OSM as of 2026-12-11, Overture 2026-11-18, Wikivoyage 2026-12-07), skipped the gate, made version 3 live and kept version 2 retired, and published [`data-2026-12-11`](../../../releases/tag/data-2026-12-11) (one CSV, 1.4 MB). The database was 94 MB. Production's `/api/v1/health?db=1` then reported version 3, and searches carry the new dates.

**The machine doesn't change the vectors.** `ENV_FILE=.env.neon uv run engine inspect embed-drift --a 1 --b 2` compares the embeddings each chunk text got in two versions. Version 1 was built on the Mac and version 2 on GitHub's runner; across 8,224 texts the largest cosine distance was 2.4e-07, far under the 1e-4 the plan allowed. So monthly builds stay on GitHub.

### Running it by hand

Actions → Refresh → Run workflow, on `main`, or from the repo folder:

```bash
gh workflow run refresh.yml --ref main
```

Two workflow runs never overlap: a second one waits for the first (the workflow's concurrency group). A refresh from the Mac (`make refresh-remote`) isn't in that group, and the database lock only keeps two builds, or two switches, from running at the same moment, not a whole refresh. So a Mac run during a workflow run can drop the workflow's new version or switch to it before its gate. Check that no Refresh run is in progress first: `gh run list --workflow refresh.yml --limit 1`. A second run on the same day replaces the CSV in that day's `data-<date>` release.

### The neighborhood pages

They follow each refresh by themselves: which places are in a neighborhood is worked out from the live index when a page is made (decision F.33). The outlines are a file in the repository, `config/areas.json`, which a refresh doesn't touch. Rebuild it when OpenStreetMap's borders have changed, or when a neighborhood or town should gain or lose its page (one needs 10 live places): with the extract in `data/cache/` (`engine fetch` puts it there) and `DATABASE_URL` pointing at a live index, run

```bash
uv run engine areas build
```

It takes about half a minute and only reads the database. Look at the diff before committing: a page whose outline is gone answers 404 from the next deploy. If an area gained or lost its page, some tests fail until they are told: `web/lib/site/areas.test.ts` counts 25 neighborhoods and 17 towns, `web/components/area/area.test.tsx` counts their 42 links, and `web/components/area/AreaLinks.tsx` names the ten on the home page.

### The T stops

They are a file in the repository too, `config/stations.json`, which a refresh doesn't touch (decision F.42). Rebuild it when the T opens, closes or renames a station and OpenStreetMap has it: with a new extract in `data/cache/`, run

```bash
uv run engine stations build
```

It takes about 15 seconds and reads no database. It prints how many stations each line has: compare that with the T's own list before committing.

### When it fails

GitHub emails a failed scheduled run to the person who first committed the workflow, or who last re-enabled it, and only if that person has email notifications for GitHub Actions turned on in their GitHub notification settings; failed runs only is enough (https://docs.github.com/en/actions/concepts/workflows-and-actions/notifications-for-workflow-runs, read 2026-12-10). So a failed run also opens an issue, "Refresh failed (YYYY-MM-DD)", which mentions the repository's owner and links the run (`.github/scripts/open-failure-issue.sh`); GitHub notifies a mention whatever the Actions email setting. A second failure on the same day adds no second issue. Close it once the refresh has run.

A failed refresh changes nothing visitors see: the live version stays live, and the site keeps serving last month's data. Open the run and read the first red step:

- **A fetch failed** (Geofabrik's OSM extract, Overture or Wikivoyage was down or slow). Each request is already tried four times, over at least a minute and a half, when a server answers "busy" (429) or fails (5xx), or the connection fails (`engine/sources/http.py`). Run it again by hand later that day or the next.
- **The build refused the data.** A source gave no places, or the new version has more than 20% fewer places than the live one (`MIN_KEEP`, `engine/index/build.py`). Usually a source's bad month; wait for its next release. If the drop is real, build by hand with `--force`.
- **The database would be too big.** The build stops if the database would pass 700 MB during the build (Neon Free allows 1 GB, decision 8.4). Check `ENV_FILE=.env.neon uv run engine db size`.
- **The gate refused the build** (once the eval queries are frozen). Its dev nDCG@10 fell more than the gate allows; the step prints by how much. Look at what changed in the sources before forcing anything.
- **The export or release step failed** after the switch. The new data is live, and only the CSV is missing. A rerun builds again, and a build first drops the version kept for rollback, so after it last month's data is gone. Check the new data first (the site, or `make e2e-deployed`). If it's wrong, roll it back (below) before you run the refresh again by hand.

A refused or failed version needs no cleanup: the next build drops it.

Each build starts by dropping the retired version, so after a failed refresh there is nothing to roll back to (decision 8.6); the live version is untouched.

## Rolling back

### The data

One previous version is kept after each switch, until the next build starts (decision 8.6). The site ships only the default embedding model in `config/models.json` (decision 8.5). A version built with another model can't be searched by meaning, so rolling back across a model change leaves search keyword-only ("Showing keyword matches only right now."), and the health check fails with "search is keyword-only". Roll the code back too (below), or refresh. For the same reason, a change of the default model is merged and refreshed together.

If a refresh made search worse:

```bash
ENV_FILE=.env.neon uv run engine index rollback
```

Running it again switches forward to the newer version. A version built before opening hours (decision F.35) has none: places then say hours aren't listed, and "Open now" finds nothing. Check the site with `/api/v1/health?db=1` and the bypass header: `indexVersion` changes at once. Copies made before the switch catch up within an hour on their own: the CDN keeps search and place answers for an hour (`s-maxage=3600`, `web/lib/api/cache.ts`; the cities list and metrics for a day), and the pages keep the place details and data dates for an hour (`cacheLife("hours")` under the tag `live-version`, `web/lib/site/cached.ts`). To clear them at once, from a folder linked to the project:

```bash
vercel cache invalidate --tag live-version
vercel cache purge --type cdn --yes
```

The first marks the pages' cached data stale: the next visit to each page still gets the old copy once and refreshes it behind (`vercel cache dangerously-delete --tag live-version --yes` makes that visit wait for fresh data instead). The second drops the CDN's copies of the API answers. Keep `--type cdn`: a plain `vercel cache purge` also clears the data cache (https://vercel.com/docs/cli/cache and https://vercel.com/docs/caching/cdn-cache/debug-cache-issues, read 2026-12-15). Not yet tried on this project; the installed CLI (59.23.2) has the commands.

Rehearsed on 2026-12-10: version 2 → 1 → 2, with `health?db=1` showing each switch straight away.

### The code

If a merge broke the site, Vercel's Instant Rollback points production back at the deployment before it, within seconds and without a rebuild: `vercel rollback` from a folder linked to the project, or the same from the dashboard. On Hobby it goes only to the immediately previous production deployment (https://vercel.com/docs/deployments/rollback-production-deployment, read 2026-12-10), so a second bad merge in a row can't be skipped past this way; revert the commits on `main` instead.

After a rollback, Vercel stops assigning the production domain to new deployments: later merges build but don't go live until one is promoted with `vercel promote <deployment URL>` (https://vercel.com/docs/instant-rollback, read 2026-12-10). So the fix is a new pull request, merged, then promoted. A rollback doesn't touch the database, and the code it goes back to must still work on the current schema.

## The health check

`.github/workflows/health.yml` runs every hour, at 17 minutes past, and by hand from Actions → Health → Run workflow. GitHub may start a scheduled run late or drop it when its runners are busy: from 12 to 15 December the 2-hourly schedule ran only 5 times, 14 to 21 hours apart, so it now asks for every hour and also checks the day before. It runs `web/scripts/check-health.mjs`, which looks at the site from outside:

- `/` without the bypass secret must not answer 2xx while the repository variable `SITE_GATED` is `true`. At launch, set it to `false`; from then on `/` must answer 200.
- `/api/v1/health`, with the bypass header, must answer `"status": "ok"`.
- `/api/v1/health?db=1` must reach the database, and the oldest source's data must be under 62 days old: two missed monthly refreshes (decision 8.9).
- `/api/v1/health?db=1` must say `"search": "hybrid"`: the live version's embedding model ships with this deployment.
- `/api/v1/health?db=1` must give the day's count of searches (`searchBudget`) with full searches left, and no flood: more searches past the budget in one day than `keywordOnlyFloodPerDay` in `config/usage.json` (see The search budget).
- The previous UTC day (`searchBudgetYesterday`) must not have had a flood either, so one after a day's last run is still caught. A spent budget yesterday is not a failure.

Its settings are the repository variables `SITE_URL` and `SITE_GATED` and the secret `VERCEL_AUTOMATION_BYPASS_SECRET`. The secret goes only to `SITE_URL`'s own address, and the check follows no redirect.

A failed run lists its problems at the top of the run, may be emailed like a failed refresh, and opens the issue "Health check failed (YYYY-MM-DD)", once a day, mentioning the owner. What each one means:

- **"the gate is open"**: production answers without Vercel's login. Check Deployment Protection: Vercel Authentication, All Deployments.
- **"the bypass secret didn't get past the gate"**: the secret in GitHub no longer matches Vercel's. See Rotating secrets.
- **"the site is down"**: look at the latest production deployment in Vercel. If a merge caused it, roll the code back.
- **"the database is down"**: look at the project in Neon's console. At a Free limit Neon suspends the compute (decision 8.4).
- **"search is keyword-only"**: the live index was built with a model this deployment doesn't ship, usually after a rollback across a model change. Roll the code back to match, or refresh (see The data).
- **"the data is N days old"**: the refresh hasn't succeeded for two months. Look at the Refresh runs, and whether the workflow is still enabled.
- **"today's search budget is spent"**: the day's full searches are used up, and search is keyword-only until midnight UTC. On a busy day that is the guard working, and nothing needs doing. If it happens day after day, look at Vercel → Usage before raising the budget (see The search budget).
- **"a flood"**: more searches past the budget today than a busy day explains. Turn on Attack Mode first, then follow The brake.
- **"a flood yesterday"**: the same, on the previous UTC day. Look at Vercel → Usage and the firewall's traffic for that day; brake if it's still going.
- **"gave no search budget"**: the site can't read or add to its count of searches, so every search is keyword-only. Usually migration 0006 isn't on Neon yet, or `grant-site` wasn't run after a migration (the site role can then read the table but not add to it): run `ENV_FILE=.env.neon uv run engine db migrate`, then `ENV_FILE=.env.neon uv run engine db grant-site bostonbites_site` (First setup: the database, step 4).

Each check wakes the database for about 5 minutes, about 0.02 CU-hours, so 24 checks a day come to about 0.5 CU-hours: some 15.5 a month of Neon Free's 100, less when GitHub drops runs or a real visit overlaps (decisions 8.9, 9.1 and F.2). On days 1 to 3 of each month the same workflow also opens the issue "Monthly cost audit (YYYY-MM)", once per month.

## The search budget

Every search that would run the embedding model first counts one unit of the day's budget, in the table `search_budget` (one row per UTC day). Past `fullSearchesPerDay` in `config/usage.json`, search serves keyword matches until midnight UTC and never loads the model, so a busy or hostile day can't use up the Vercel account's Active CPU, which the owner's other sites share (decisions 8.10 and 9.1). The eval harness (`EVAL_MODE=1`) never counts. Neither does a search for words the same server embedded lately, with another filter, page or location, since it runs no model (decision F.31).

- **See today's count**: `/api/v1/health?db=1` with the bypass header gives `searchBudget`: the day, the searches so far and the budget. Searches past the budget keep counting, so `used` minus `limit` is the day's keyword-only searches.
- **Change the budget**: edit `fullSearchesPerDay` in `config/usage.json` in a pull request; it takes effect with the deploy. Size it from Vercel → Usage, what the other sites leave of the 4 Active CPU hours, with the measurements in `docs/private/vercel-usage.md`.
- **Test runs spend it**: a deployed browser run (`make e2e-deployed`) spends some of the day's full searches on production. The local suites don't: their databases keep the real days at 0.
- **A keyword-only answer** is cached for 5 minutes on the CDN (the API) and for about a minute in the search page's memory, instead of an hour, so full search is back within minutes of midnight UTC; a page answering keyword-only that no one opened since may be shown once more.

## Visitor ratings

Visitors rate a place 1 to 5 stars on its page (decision F.25). The table `place_rating` keeps only the place key and its sources' keys (`source_keys`), the stars and the time; the site's role may add and read ratings, never change or delete them. Limits are in `config/usage.json`: `ratingsPerDay` across the site, `ratingsPerPlacePerDay` on one place, `ratingsMaxRows` in all; past one, the API answers 503 `ratings_full` and the form says ratings are paused for today. Ratings never change the ranking.

- **See them**: in Neon's SQL editor, `select place_key, count(*), round(avg(stars), 2) from place_rating group by 1 order by 2 desc limit 20;`, or for the last day `... where created_at > now() - interval '1 day' ...`.
- **Pause them**: set `ratingsPerDay` to 0 in a pull request; it takes effect with the deploy.
- **Remove spam**: as the owner, with the writer role (the site's role can't delete), `delete from place_rating where place_key = '<key>' and created_at > '<when it started>';` after checking the same `where` with `select count(*)`. The place's summary on the site updates within about five minutes, or with the next deploy.
- **After a data refresh**: a place counts every rating that shares a key with it (its own or one of its sources'; `source_keys` holds all of them as they were when rated), so ratings survive while one of those sources remains, even when the place's own key changes.

## The firewall rule

Hobby allows one rate-limit rule per project (decision 8.10), and bostonbites uses it on every path except the files the CDN serves without the app: Next's built files (`/_next/static/`) and the map worker. So a flood of page requests from one address is turned away with 429 before it reaches a function. The rule is defined in `web/lib/site/rate-limit.mjs`; its limit, window and id are in `docs/private/firewall-rule.md` (owner only, not in the repository).

- **One visit's cost**: the home page, a search, a place page and back send at most 5 requests the rule counts, since no link prefetches (`web/e2e/rule-count.spec.ts`).
- **Apply or change it**: from `web/`, `node scripts/firewall-rule.mjs --limit <requests> --window <seconds> --id <rule id>` prints the update, and `| vercel api '/v1/security/firewall/config?projectId=<project id>&teamId=<team id>' -X PATCH --input -` sends it (Vercel's API: https://vercel.com/docs/rest-api/security/update-firewall-configuration, read 2026-12-11). Then check Vercel → bostonbites → Firewall shows the rule as "Rate limit every page", and record the numbers in `docs/private/firewall-rule.md`. Hobby's window runs from 10 s to 10 minutes, and the script refuses others.
- **Test runs pause it**: the deployed browser suite would trip it, so `make e2e-deployed` asks you to pause the rule (Vercel → bostonbites → Firewall) before the run and to turn it back on after, also when the suite fails.

**Checked in production, 2026-12-12**, with the site still gated, after pull request #7 (`28f7e7b`) and the site-wide rule went live:

- Home, About and How search works answered from the prerendered cache (`PRERENDER`, then `HIT`); a place page answered `MISS`, then `HIT`.
- The health check passed, with the day's count readable.
- With the day's count set on Neon just under the budget, new searches ran in full until it was reached; the next said "Showing keyword matches only right now." and still listed places. The count was then put back to its real value.
- Past the rule's limit, the next request got 429, marked as blocked by Vercel.
- A made-up file under `/_next/static/` got Vercel's cached "Not Found", so no function ran.
- One runtime error: the first search after the deploy ran past the database's 3 s limit and fell back to keywords (E81, fixed by decision 9.5). And reloading a search counted it again (E82, accepted in decision 9.3).

## The brake

When the health check reports a flood, or Vercel → Usage climbs faster than visitors explain:

1. **Attack Mode**: Vercel → bostonbites → Firewall → Attack Mode, for 1, 6 or 24 hours; or `vercel firewall attack-mode enable --duration 6h` (https://vercel.com/docs/cli/firewall, read 2026-12-11). Visitors get a browser challenge first. It's free, and the requests it blocks don't count toward usage (decision 8.10).
2. **For a long attack, gate the site again**: Vercel → bostonbites → Settings → Deployment Protection → Vercel Authentication on **All Deployments**, production included (as before launch), and the repository variable `SITE_GATED` back to `true` with `gh variable set SITE_GATED --body true`, so the health check expects the gate. Undo both, in the other order, once it's over.

## Rotating secrets

Rotate a secret when it may have leaked, and after anyone who had it no longer should. Make every new value in your own terminal, keep it in your password manager, and don't paste it into chat, an issue or a commit.

**The site role's password** (`bostonbites_site`, inside Vercel's `DATABASE_URL`):

1. Reset it in Neon's console (the branch's **Roles** page → `bostonbites_site` → **Reset password**) or with `neon roles reset-password bostonbites_site`, and keep the new one in your password manager (see Setting a role's password). Then run `ENV_FILE=.env.neon uv run engine db grant-site bostonbites_site`, which stops if the role is in `neon_superuser`. The old password stops working at once, so the site's database requests fail until step 3.
2. In Vercel → the project → Environment Variables, edit `DATABASE_URL` for Production and Preview, with only the password changed.
3. Redeploy production, since a changed variable reaches only new deployments (https://vercel.com/docs/environment-variables/managing-environment-variables): `vercel redeploy <the production deployment's URL>`.
4. Check: `/api/v1/health?db=1` with the bypass header answers 200, or run the Health workflow by hand.

**Setting a role's password.** Let Neon make it with a reset (the console's **Reset password**, `neon roles reset-password <role>`, or the API), and never set the real one with SQL. Neon's page on roles (https://neon.com/docs/manage/roles, read 2026-12-15) says a password set in SQL is saved in `pg_stat_statements` and in the SQL Editor's query history, and that psql's `\password` fails on Neon, which takes only plaintext passwords. A reset is also how that page keeps a restricted role's password out of SQL ("Create a restricted role without exposing its password"), and it says the role keeps its grants through the reset. Neon keeps a copy of each password it makes and shows it in the Connect dialog; this project's password storage can't be turned off (decision F.11).

**The owner's password** (`neondb_owner`, in `.env.neon` and the GitHub secret `NEON_WRITER_URL`). Reset it in Neon's console (the **Roles** page → `neondb_owner` → **Reset password**) or with `neon roles reset-password neondb_owner`, not with SQL (see Setting a role's password). Then replace the password in `.env.neon`'s `DATABASE_URL` line, and set the GitHub secret again with the command under The monthly refresh. No redeploy: the site doesn't use this role.

**The bypass secret** (`VERCEL_AUTOMATION_BYPASS_SECRET`, in `.env.deploy` and GitHub):

1. Vercel → the project → Settings → Deployment Protection → Protection Bypass for Automation: add a new secret.
2. Put it in `.env.deploy`, and in GitHub with `gh secret set VERCEL_AUTOMATION_BYPASS_SECRET`, which asks for the value.
3. Run the Health workflow by hand; it must pass.
4. Revoke the old secret in the same Vercel settings. No redeploy: the site never reads it, only the tests and the health check send it.

**`FEEDBACK_SECRET`** (Vercel, Production only): make a new one with `openssl rand -hex 32`, edit the variable in Vercel, and redeploy production. Every vote token is signed with this key (decision C.8), so tokens issued before the redeploy stop working: a vote from a results page that was already open, or from a search answer the CDN still holds, gets 422 until that search is made again. Votes already stored are unaffected.

## The monthly cost audit

Everything runs on free plans with no payment method, and nothing here can be billed. The audit makes sure it stays that way. Do it when the issue "Monthly cost audit (YYYY-MM)" opens, then close the issue.

1. **Both scheduled workflows are still on.** GitHub turns off a public repository's scheduled workflows after 60 days with no repository activity, and its docs mention no notice (decision 8.9). Each Health run turns both on again through GitHub's API (its `keepalive` job), but GitHub doesn't say whether that resets the 60 days, so check anyway. Run `gh workflow list --all`: Refresh and Health must both say `active`. If one doesn't, turn it on with `gh workflow enable Refresh` (or `Health`). Failure emails then go to whoever turned it on.
2. **Each billing page**, on GitHub, Vercel and Neon, shows three things: a free plan; no payment method (on GitHub, an Actions budget of $0 also counts); and the month's usage as a share of each limit. Vercel's shares are only on Vercel → Usage (its billing API lists charges, and Hobby has none); write them in `docs/private/vercel-usage.md`, and in the table below say they are there.
3. **The database's size:** `ENV_FILE=.env.neon uv run engine db size`, against the 700 MB budget.
4. **Add a row** to the table below.

Stop and look before the next refresh if any page shows a charge, a payment method, or usage above 80% of a limit.

| Date | GitHub | Vercel | Neon | Database | Workflows | By |
|---|---|---|---|---|---|---|
| 2026-12-10 | No payment method. Repository public, so Actions minutes are free; caches 2.66 GB of the 10 GB per repository | Hobby, active, no trial, no payment method; no billing data for the period | Free (`free_v3`), no payment method; this month 1.08 active hours at 0.25 CU (about 0.27 of 100 CU-hours), 5.5 MB of 5 GB transfer | 94 MB of 700 | CI, Health, Refresh `active` (the schedules start once merged to `main`) | owner (payment methods), agent (the rest) |
| 2026-12-15 | Repository public, so Actions minutes are free; caches 2.74 GB of the 10 GB per repository. Payment methods not rechecked | Hobby, `active`, no trial; no charges recorded for December. Payment methods not rechecked | Free (`free_v3`); this month 3.8 active hours at 0.25 CU (about 0.95 of 100 CU-hours), 9.5 MB of 5 GB transfer. Payment methods not rechecked | 99 MB of 700 | CI, Health, Refresh `active` | agent (Phase 9.3 audit; payment methods still the owner's) |
| 2026-12-16 | No payment method. Repository public, so Actions minutes are free; caches 2.74 GB of the 10 GB per repository | Hobby, active, no trial, no payment method. Usage shares are in `docs/private/vercel-usage.md` | Free (`free_v3`, $0 a month), no payment method; this month 5.4 active hours at 0.25 CU (about 1.4 of 100 CU-hours), 9.8 MB of 5 GB transfer | 99 MB of 700 | CI, Health, Refresh `active` | agent, on the owner's signed-in billing pages |

### Vercel's limits are shared

bostonbites shares the owner's Vercel Hobby account with other sites. Hobby's included usage is counted per month and enforced on the account (Vercel's "team") as a whole: "Vercel can pause a Hobby team that exceeds its included usage limits", and "a paused Hobby team doesn't resume on its own" (https://vercel.com/docs/limits/fair-use-guidelines, updated 2026-11-12). So bostonbites running out would take the owner's other sites down too. Active CPU (4 CPU-hours a month on Hobby, https://vercel.com/docs/plans/hobby, updated 2026-11-12) is the allowance to watch; while the site is gated, bostonbites uses almost none of it.

What the site uses per request, what the allowance covers, and the guard's settings are in `docs/private/vercel-usage.md` (owner only, not in the repository).

**Watch Usage by hand.** The health check sees floods of searches only. Requests that claim no search, such as made-up place pages, API calls with new query strings or the same words searched again and again (decision F.31), still run a function each, and enough of them from many addresses could spend the allowance while the check stays green (decision 9.2). So look at Vercel → Usage, Active CPU in particular, every day in launch week and every week after; brake (The brake) when it climbs faster than visitors explain.

**Before launch:** going public waits for the usage guard (decision 8.10): the search budget, the firewall rule, pages served without a function, and the hourly health check. When something gets past them, see The brake. Attack Mode is free, and the requests it blocks don't count toward usage (https://vercel.com/docs/vercel-firewall/attack-mode, read 2026-12-10).
