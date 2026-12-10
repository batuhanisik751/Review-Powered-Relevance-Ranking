// The end-to-end suite's database: rprr_web_e2e_test, made fresh at the start of each run
// on the local Postgres (make up), or on the server TEST_DATABASE_URL names. It stays
// after a run, so a failure can be looked into; the next run replaces it. Same rules as the
// unit tests' tests/global-setup.ts: only a server on this machine unless named.
// Callers pass the repo root: Playwright loads this file as CommonJS, where import.meta
// doesn't exist, and prepare-db.mjs as an ES module, where __dirname doesn't.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseEnv } from "node:util";

export const E2E_DATABASE = "rprr_web_e2e_test";
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);

/** The Postgres server's admin URL: TEST_DATABASE_URL, else DATABASE_URL (env, then the repo's .env). */
export function serverUrl(repoRoot) {
  const explicit = process.env.TEST_DATABASE_URL?.trim();
  if (explicit) return new URL(explicit);
  let url = process.env.DATABASE_URL?.trim();
  const envFile = join(repoRoot, ".env");
  if (!url && existsSync(envFile)) url = parseEnv(readFileSync(envFile, "utf8")).DATABASE_URL?.trim();
  if (!url) throw new Error("DATABASE_URL is not set: run make up, or set TEST_DATABASE_URL");
  const parsed = new URL(url);
  if (!LOCAL_HOSTS.has(parsed.hostname)) {
    throw new Error("DATABASE_URL is not on this machine; set TEST_DATABASE_URL for the e2e suite");
  }
  return parsed;
}

/** The URL of the e2e database on that server. */
export function e2eDatabaseUrl(repoRoot) {
  const url = new URL(serverUrl(repoRoot).href);
  url.pathname = `/${E2E_DATABASE}`;
  return url.href;
}
