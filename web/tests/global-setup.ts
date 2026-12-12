import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { Client } from "pg";
import type { TestProject } from "vitest/node";

// Three throwaway databases on the local Postgres (make up), made fresh for each run:
// - rprr_web_test: migrated and seeded from tests/fixtures/search_seed.json
// - rprr_web_empty_test: migrated, with no index version (the "index not ready" case)
// - rprr_web_two_versions_test: seeded twice, so the first build is kept as retired (as
//   after a refresh, decision 8.6); its names and dates are marked so a site query that
//   reads the retired version shows it (lib/live-only.test.ts)
// - rprr_web_bare_test: never migrated, no tables at all (CI's build runs on such a database)
// In the first three, the real days (yesterday to tomorrow) never count up in search_budget: the
// suite's own searches claim about 80 units a run against the real budget (decision 9.1,
// 100 a day), and past it later tests would silently go keyword-only. Counting is tested on
// days far from now (lib/search/budget.test.ts).
// Like the Python tests, this only touches a server on this machine unless
// TEST_DATABASE_URL names one.

declare module "vitest" {
  export interface ProvidedContext {
    databaseUrl: string;
    emptyDatabaseUrl: string;
    twoVersionsDatabaseUrl: string;
    bareDatabaseUrl: string;
  }
}

const REPO_ROOT = fileURLToPath(new URL("../../", import.meta.url));
const SEEDED = "rprr_web_test";
const EMPTY = "rprr_web_empty_test";
const TWO_VERSIONS = "rprr_web_two_versions_test";
const BARE = "rprr_web_bare_test";
export const RETIRED_NAME = "Retired copy of ";
export const RETIRED_DATE = "1999-01-01";
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);

function serverUrl(): URL {
  const explicit = process.env.TEST_DATABASE_URL?.trim();
  if (explicit) return new URL(explicit);
  const env = `${REPO_ROOT}.env`;
  if (!process.env.DATABASE_URL && existsSync(env)) process.loadEnvFile(env);
  const url = process.env.DATABASE_URL?.trim();
  if (!url) throw new Error("DATABASE_URL is not set: run make up, or set TEST_DATABASE_URL");
  const parsed = new URL(url);
  if (!LOCAL_HOSTS.has(parsed.hostname)) {
    throw new Error("DATABASE_URL is not on this machine; set TEST_DATABASE_URL for web tests");
  }
  return parsed;
}

function withDatabase(server: URL, name: string): string {
  const url = new URL(server.href);
  url.pathname = `/${name}`;
  return url.href;
}

async function admin(server: URL, statements: string[]): Promise<void> {
  const client = new Client({ connectionString: server.href, connectionTimeoutMillis: 5000 });
  try {
    await client.connect();
  } catch (err) {
    throw new Error(`can't reach the test Postgres (is it running? make up): ${(err as Error).message}`);
  }
  try {
    for (const sql of statements) await client.query(sql);
  } finally {
    await client.end();
  }
}

function engine(args: string[], databaseUrl: string): void {
  execFileSync("uv", ["run", "engine", ...args], {
    cwd: REPO_ROOT,
    env: { ...process.env, DATABASE_URL: databaseUrl },
    stdio: ["ignore", "ignore", "inherit"],
  });
}

// A test database only: keeps the real days at 0, whatever the claim adds.
const NO_COUNT_NEAR_NOW = [
  "create function rprr_test_no_count_near_now() returns trigger language plpgsql as $$ " +
    "begin if new.day between current_date - 1 and current_date + 1 then new.used := 0; end if; return new; end $$",
  "create trigger rprr_test_no_count_near_now before insert or update on search_budget " +
    "for each row execute function rprr_test_no_count_near_now()",
];

export default async function setup(project: TestProject) {
  const server = serverUrl();
  const drop = (name: string) => `drop database if exists ${name} with (force)`;
  const names = [SEEDED, EMPTY, TWO_VERSIONS, BARE];
  await admin(server, [...names.map(drop), ...names.map((n) => `create database ${n}`)]);
  const seeded = withDatabase(server, SEEDED);
  const empty = withDatabase(server, EMPTY);
  const two = withDatabase(server, TWO_VERSIONS);
  engine(["db", "migrate"], seeded);
  engine(["db", "seed-test"], seeded);
  engine(["db", "migrate"], empty);
  engine(["db", "migrate"], two);
  engine(["db", "seed-test"], two);
  engine(["db", "seed-test"], two);
  await admin(new URL(two), [
    "update place set name = '" + RETIRED_NAME + "' || name " +
      "where index_version = (select id from index_version where status = 'retired')",
    "update index_version set sources = sources || jsonb_build_object('data_as_of', " +
      "(select jsonb_object_agg(k, '" + RETIRED_DATE + "') from jsonb_object_keys(sources -> 'data_as_of') k)) " +
      "where status = 'retired'",
  ]);
  for (const url of [seeded, empty, two]) await admin(new URL(url), NO_COUNT_NEAR_NOW);
  project.provide("databaseUrl", seeded);
  project.provide("emptyDatabaseUrl", empty);
  project.provide("twoVersionsDatabaseUrl", two);
  project.provide("bareDatabaseUrl", withDatabase(server, BARE));
  return async () => {
    await admin(server, names.map(drop));
  };
}
