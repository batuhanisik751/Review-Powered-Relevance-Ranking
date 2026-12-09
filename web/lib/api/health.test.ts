import { NextRequest } from "next/server";
import type { Pool } from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, inject, it, vi } from "vitest";

import { createPool } from "@/lib/db";

import { GET } from "@/app/api/v1/health/route";

import { health } from "./health";

// The routes take their pool from getPool(); tests point it at the seeded, the empty or
// an unreachable database, or leave it unset (DATABASE_URL missing).
const state = vi.hoisted(() => ({ db: null as Pool | null }));
// connection() needs a Next request scope; outside one (here) it only has to resolve.
vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  connection: async () => {},
}));
vi.mock("@/lib/db", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/db")>();
  return {
    ...real,
    getPool: () => {
      if (!state.db) throw new real.DbUnavailable("DATABASE_URL is not set");
      return state.db;
    },
  };
});

let seeded: Pool;
let empty: Pool;
let down: Pool;

beforeAll(() => {
  seeded = createPool(inject("databaseUrl"));
  empty = createPool(inject("emptyDatabaseUrl"));
  down = createPool("postgresql://x@127.0.0.1:1/x");
});

afterEach(() => {
  state.db = null;
  vi.restoreAllMocks();
});

afterAll(async () => {
  await Promise.all([seeded.end(), empty.end(), down.end()]);
});

const deep = () => GET(new NextRequest("http://localhost/api/v1/health?db=1"));

describe("health", () => {
  it("plain health answers without the database", async () => {
    for (const db of [down, null]) {
      state.db = db; // unreachable or unset: plain /health doesn't look
      const res = await GET(new NextRequest("http://localhost/api/v1/health"));
      expect(res.status).toBe(200);
      expect(res.headers.get("cache-control")).toBe("no-store");
      expect(await res.json()).toEqual({ status: "ok" });
    }
    const odd = await GET(new NextRequest("http://localhost/api/v1/health?deep=1"));
    expect(odd.status).toBe(422);
  });

  it("health?db=1 reports the live version", async () => {
    const { rows } = await seeded.query(
      "select id, sources -> 'data_as_of' as d from index_version where status = 'live'",
    );
    const expected = { status: "ok", db: "ok", indexVersion: Number(rows[0].id), dataAsOf: rows[0].d };
    expect(await health(seeded)).toEqual(expected);

    state.db = seeded;
    const res = await deep();
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toEqual(expected);
  });

  it("health without a live version is 503", async () => {
    state.db = empty;
    const res = await deep();
    expect(res.status).toBe(503);
    expect((await res.json()).error.code).toBe("index_not_ready");
  });

  it("health with the database down is 503", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    for (const db of [down, null]) {
      state.db = db;
      const res = await deep();
      expect(res.status).toBe(503);
      expect(res.headers.get("cache-control")).toBe("no-store");
      expect(res.headers.get("retry-after")).toBe("30");
      expect((await res.json()).error.code).toBe("db_unavailable");
    }
  });
});
