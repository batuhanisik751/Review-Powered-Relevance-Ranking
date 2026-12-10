# Runbook

How bostonbites runs in production: a Neon Free database, the site on Vercel Hobby, and two GitHub Actions workflows (the monthly refresh and the daily health check). Everything here is free and no account has a payment method; if any screen asks for a card, stop.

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
   CREATE ROLE bostonbites_site WITH LOGIN;
   ```

   It has no password yet, so nothing can log in as it. The owner sets one when the site is connected to Vercel: make it in your own terminal with `openssl rand -hex 24` (48 characters, safe in a URL, well past Neon's 60-bit minimum), keep it in your password manager, and run `ALTER ROLE bostonbites_site WITH PASSWORD '<the password>';` in the SQL Editor.
4. **Tables, grants and the first load.** These need no secrets typed:

   ```bash
   ENV_FILE=.env.neon uv run engine db migrate
   ENV_FILE=.env.neon uv run engine db grant-site bostonbites_site
   ENV_FILE=.env.neon make refresh-remote
   ENV_FILE=.env.neon uv run engine db size
   ```

   - `grant-site` lets the role read every table (and any a later migration adds), add votes and nothing else, with a 3 s statement timeout.
   - `refresh-remote` runs migrations, fetches the sources, builds a version, gates it, switches it live and exports the OSM data. Until the eval queries are frozen, the gate prints "gate skipped".
   - The database must stay under 700 MB.

**Status:** the project and the site's role were made on 2026-12-09 (steps 1 and 3). First load on 2026-12-10 with `make refresh-remote`: about 2 minutes, 8,013 places, index version 1 live, 49 MB during the build and 52 MB at rest; the gate was skipped because the eval queries aren't frozen yet.

## First setup: the site on Vercel

The site is the Vercel project `bostonbites` on the Hobby plan, gated behind Vercel login until launch (decisions 8.2 and 8.8).

1. **The project.** `vercel project add bostonbites` creates it without deploying. Its settings, made through `vercel api` on 2026-12-10:
   - Root Directory `web`, with files outside it readable (the site reads `../config/models.json`);
   - framework Next.js, Node 22 (as `web/.nvmrc` and CI);
   - Vercel Authentication on **All Deployments**, production included;
   - one firewall rule: `/search`, `/api/v1/search` and `/api/v1/feedback`, 100 requests per 60 s per IP, answered with 429.
2. **The site role's password.** Make one in your own terminal with `openssl rand -hex 24`, keep it in your password manager, and run `ALTER ROLE bostonbites_site WITH PASSWORD '<the password>';` in Neon's SQL Editor.
3. **Environment variables** (Vercel → the project → **Environment Variables** in the sidebar), each with Type **Secret**, so the value can't be read back (Vercel's docs, updated 2026-08-28, renamed Sensitive to Secret):
   - `DATABASE_URL`, for Production and Preview: `postgresql://bostonbites_site:<the password>@<pooled host>/neondb?sslmode=verify-full`. The pooled host is the endpoint's host with `-pooler` after its first part (Neon's Connect dialog shows it with pooling on). `verify-full` checks Neon's certificate and stops a warning from `pg`.
   - `FEEDBACK_SECRET`, for **Production only**, so previews can't record votes: the output of `openssl rand -hex 32`.
4. **The bypass secret for automated tests.** Vercel → the project → Settings → Deployment Protection → Protection Bypass for Automation: add a secret. Put it in `.env.deploy` after `VERCEL_AUTOMATION_BYPASS_SECRET=`, and in GitHub with `gh secret set VERCEL_AUTOMATION_BYPASS_SECRET --repo batuhanisik751/Review-Powered-Relevance-Ranking`, which asks for the value.
5. **Git.** Connect the GitHub repository last, once steps 2–4 are done, so the first build already has its settings. Done on 2026-12-10 with `vercel git connect <repo URL> --cwd <a scratch folder holding .vercel/project.json>`, which links without adding a `.vercel` folder to the repository; the production branch is `main`, and connecting deployed nothing.
6. **The first build.** A new project's first deployment is always production, whatever the branch (Vercel's docs), so the first push of `phase-8` on 2026-12-10 went to production, behind the gate. To check a deployment: without the bypass secret, `/` must answer 302 to Vercel's login; with the `x-vercel-protection-bypass` header, `/api/v1/health?db=1` must answer 200 with the live `indexVersion`, and a search must return places. A vote with a made-up token must get 422.

Neon's pooler accepts a client's `statement_timeout` startup setting but ignores it (measured 2026-12-10: `show statement_timeout` gave 0 through the pooler). The site's 3 s limit therefore comes from the role itself (`engine db grant-site`), which Postgres applies when the pooler logs in as `bostonbites_site`.
