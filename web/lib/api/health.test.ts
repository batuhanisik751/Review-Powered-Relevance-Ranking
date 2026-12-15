import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { NextRequest } from "next/server";
import type { Pool } from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, inject, it, vi } from "vitest";

import { createPool } from "@/lib/db";

import { GET } from "@/app/api/v1/health/route";

import { claimSearch, FULL_SEARCHES_PER_DAY } from "@/lib/search/budget";

import { health } from "./health";

import { rolledBack } from "../../tests/rolled-back";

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
      "select id, sources -> 'data_as_of' as d, embed_model from index_version where status = 'live'",
    );
    const expected = {
      status: "ok",
      db: "ok",
      indexVersion: Number(rows[0].id),
      dataAsOf: rows[0].d,
      embedModel: rows[0].embed_model,
      search: "hybrid",
    };
    // A day no other test file searches on: their searches count on the real date.
    expect(await health(seeded, new Date("2096-07-01T08:00:00Z"))).toEqual({
      ...expected,
      searchBudget: { day: "2096-07-01", used: 0, limit: FULL_SEARCHES_PER_DAY },
      searchBudgetYesterday: { day: "2096-06-30", used: 0, limit: FULL_SEARCHES_PER_DAY },
    });

    state.db = seeded;
    const res = await deep();
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toEqual({
      ...expected,
      searchBudget: { day: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/), used: expect.any(Number), limit: FULL_SEARCHES_PER_DAY },
      searchBudgetYesterday: {
        day: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
        used: expect.any(Number),
        limit: FULL_SEARCHES_PER_DAY,
      },
    });
  });

  it("health?db=1 counts the day's searches", async () => {
    await rolledBack(seeded, async (db) => {
      await claimSearch(db, "2096-07-02");
      await claimSearch(db, "2096-07-02");
      await claimSearch(db, "2096-07-03");
      const late = await health(db, new Date("2096-07-02T23:59:59Z"));
      expect(late.searchBudget).toEqual({ day: "2096-07-02", used: 2, limit: FULL_SEARCHES_PER_DAY });
      // Early the next day, the day that ended is reported beside the new one (E91).
      const next = await health(db, new Date("2096-07-03T00:30:00Z"));
      expect(next.searchBudget).toEqual({ day: "2096-07-03", used: 1, limit: FULL_SEARCHES_PER_DAY });
      expect(next.searchBudgetYesterday).toEqual({ day: "2096-07-02", used: 2, limit: FULL_SEARCHES_PER_DAY });
    });
  });

  // Deployed before migration 0006 reached the database, or a role that can't read the
  // table: the site still answers, and the health check says what's missing.
  it("health?db=1 gives no budget when it can't read one", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    await rolledBack(seeded, async (db) => {
      await db.query("create role rprr_health_no_budget nologin");
      await db.query("grant select on index_version to rprr_health_no_budget");
      await db.query("set local role rprr_health_no_budget");
      const res = await health(db, new Date("2096-07-04T12:00:00Z"));
      expect(res).toMatchObject({ status: "ok", db: "ok", search: "hybrid", searchBudget: null, searchBudgetYesterday: null });
    });
    expect(spy.mock.calls.map((c) => c.join(" "))).toEqual([
      "health: no search budget: the site can't add to search_budget (run engine db grant-site)",
    ]);
  });

  it("health?db=1 gives no budget before migration 0006", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    await rolledBack(seeded, async (db) => {
      await db.query("drop table search_budget");
      const res = await health(db, new Date("2096-07-08T12:00:00Z"));
      expect(res).toMatchObject({ status: "ok", db: "ok", searchBudget: null });
    });
    expect(spy.mock.calls.map((c) => c.join(" "))).toEqual(["health: no search budget: database error 42P01"]);
  });

  // After `engine db migrate` without `grant-site`, default privileges let the site role read
  // search_budget but not write it: every claim fails and search is keyword-only, so health
  // must not report a count it can't add to (final review, Important 1).
  it("health?db=1 gives no budget when the site can read the count but not add to it", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    await rolledBack(seeded, async (db) => {
      await db.query("create role rprr_health_read_only nologin");
      await db.query("grant select on index_version, search_budget to rprr_health_read_only");
      await db.query("set local role rprr_health_read_only");
      const res = await health(db, new Date("2096-07-06T12:00:00Z"));
      expect(res).toMatchObject({ status: "ok", db: "ok", searchBudget: null });
    });
    expect(spy.mock.calls.map((c) => c.join(" "))).toEqual([
      "health: no search budget: the site can't add to search_budget (run engine db grant-site)",
    ]);
  });

  it("health?db=1 gives the budget to a role that can count searches", async () => {
    await rolledBack(seeded, async (db) => {
      await db.query("create role rprr_health_counts nologin");
      await db.query("grant select on index_version to rprr_health_counts");
      await db.query("grant select, insert, update on search_budget to rprr_health_counts");
      await db.query("set local role rprr_health_counts");
      const res = await health(db, new Date("2096-07-07T12:00:00Z"));
      expect(res.searchBudget).toEqual({ day: "2096-07-07", used: 0, limit: expect.any(Number) });
    });
  });

  // A rollback to a version built with another model leaves every search keyword-only
  // (decision 8.5 ships one model); the health check must see it (checklist E66).
  it("health?db=1 says search is keyword-only when the live version's model isn't here", async () => {
    const noModels = mkdtempSync(path.join(tmpdir(), "rprr-no-model-"));
    vi.stubEnv("MODEL_DIR", noModels);
    try {
      state.db = seeded;
      const res = await deep();
      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({ status: "ok", db: "ok", search: "keyword_only" });
    } finally {
      vi.unstubAllEnvs();
      rmSync(noModels, { recursive: true });
    }
  });

  it("health?db=1 says search is keyword-only when the live model isn't configured", async () => {
    const { rows } = await seeded.query("select id, sources -> 'data_as_of' as d from index_version where status = 'live'");
    await rolledBack(seeded, async (db) => {
      await db.query("update index_version set embed_model = 'no-such-model' where status = 'live'");
      expect(await health(db, new Date("2096-07-05T12:00:00Z"))).toEqual({
        status: "ok",
        db: "ok",
        indexVersion: Number(rows[0].id),
        dataAsOf: rows[0].d,
        embedModel: "no-such-model",
        search: "keyword_only",
        searchBudget: { day: "2096-07-05", used: 0, limit: FULL_SEARCHES_PER_DAY },
        searchBudgetYesterday: { day: "2096-07-04", used: 0, limit: FULL_SEARCHES_PER_DAY },
      });
    });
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
