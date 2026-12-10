// Makes the e2e database fresh: drop, create, migrate, and seed tests/fixtures/e2e_seed.json
// (more than one page of results, and a Wikivoyage key with "#", "/", spaces and an accent).
// Playwright's webServer runs this before it builds and starts the site.
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import pg from "pg";

import { E2E_DATABASE, e2eDatabaseUrl, serverUrl } from "./db.mjs";

const REPO_ROOT = fileURLToPath(new URL("../../", import.meta.url));
const admin = new pg.Client({ connectionString: serverUrl(REPO_ROOT).href, connectionTimeoutMillis: 5000 });
try {
  await admin.connect();
} catch (err) {
  console.error(`can't reach the test Postgres (is it running? make up): ${err.message}`);
  process.exit(1);
}
try {
  await admin.query(`drop database if exists ${E2E_DATABASE} with (force)`);
  await admin.query(`create database ${E2E_DATABASE}`);
} finally {
  await admin.end();
}
const env = { ...process.env, DATABASE_URL: e2eDatabaseUrl(REPO_ROOT) };
for (const args of [["db", "migrate"], ["db", "seed-test", "--seed", "tests/fixtures/e2e_seed.json"]]) {
  execFileSync("uv", ["run", "engine", ...args], { cwd: REPO_ROOT, env, stdio: ["ignore", "inherit", "inherit"] });
}
