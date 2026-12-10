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
