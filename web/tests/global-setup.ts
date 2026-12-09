import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { Client } from "pg";
import type { TestProject } from "vitest/node";

// Two throwaway databases on the local Postgres (make up), made fresh for each run:
// - rprr_web_test: migrated and seeded from tests/fixtures/search_seed.json
// - rprr_web_empty_test: migrated, with no index version (the "index not ready" case)
// Like the Python tests, this only touches a server on this machine unless
// TEST_DATABASE_URL names one.

declare module "vitest" {
  export interface ProvidedContext {
    databaseUrl: string;
    emptyDatabaseUrl: string;
  }
}

const REPO_ROOT = fileURLToPath(new URL("../../", import.meta.url));
const SEEDED = "rprr_web_test";
const EMPTY = "rprr_web_empty_test";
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

export default async function setup(project: TestProject) {
  const server = serverUrl();
  const drop = (name: string) => `drop database if exists ${name} with (force)`;
  await admin(server, [drop(SEEDED), drop(EMPTY), `create database ${SEEDED}`, `create database ${EMPTY}`]);
  const seeded = withDatabase(server, SEEDED);
  const empty = withDatabase(server, EMPTY);
  engine(["db", "migrate"], seeded);
  engine(["db", "seed-test"], seeded);
  engine(["db", "migrate"], empty);
  project.provide("databaseUrl", seeded);
  project.provide("emptyDatabaseUrl", empty);
  return async () => {
    await admin(server, [drop(SEEDED), drop(EMPTY)]);
  };
}
