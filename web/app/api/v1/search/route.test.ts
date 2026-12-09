import { NextRequest } from "next/server";
import type { Pool } from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, inject, it, vi } from "vitest";

import { createPool } from "@/lib/db";
import { search } from "@/lib/search/search";

import { GET, MAX_Q_CHARS } from "./route";

// The real search() on the seeded test database, wrapped so tests can see what the route
// passed it and point it at the empty database.
const state = vi.hoisted(() => ({ db: null as Pool | null }));
vi.mock("@/lib/search/search", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/search/search")>();
  return { ...real, search: vi.fn((req) => real.search(req, { db: state.db! })) };
});

let seeded: Pool;
let empty: Pool;

beforeAll(() => {
  seeded = createPool(inject("databaseUrl"));
  empty = createPool(inject("emptyDatabaseUrl"));
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.mocked(search).mockClear();
  state.db = seeded;
});

afterAll(async () => {
  await Promise.all([seeded.end(), empty.end()]);
});

async function get(query: string) {
  state.db ??= seeded;
  const res = await GET(new NextRequest(`http://localhost/api/v1/search?${query}`));
  expect(res.headers.get("cache-control")).toBe("no-store");
  return { status: res.status, body: await res.json() };
}

const weights = encodeURIComponent(JSON.stringify({ dist: 0, rel: 2 }));

describe("GET /api/v1/search", () => {
  it("production ignores eval params", async () => {
    vi.stubEnv("EVAL_MODE", "");
    const { status, body } = await get(`q=pizza&mode=dense&weights=${weights}&indexVersion=999999`);
    expect(status).toBe(200);
    expect(body.results[0].name).toBe("Slice Theory Pizza");
    const req = vi.mocked(search).mock.calls[0][0];
    expect(req.mode).toBeUndefined();
    expect(req.weights).toBeUndefined();
    expect(req.indexVersion).toBeUndefined();
    // Malformed eval params are ignored too, not errors.
    expect((await get("q=pizza&mode=fast&weights=nope")).status).toBe(200);
  }, 30_000);

  it("eval mode accepts mode and weights", async () => {
    vi.stubEnv("EVAL_MODE", "1");
    const { status, body } = await get(`q=pizza&mode=lexical&weights=${weights}`);
    expect(status).toBe(200);
    expect(body.results[0].name).toBe("Slice Theory Pizza");
    const req = vi.mocked(search).mock.calls[0][0];
    expect(req.mode).toBe("lexical");
    expect(req.weights).toEqual({ dist: 0, rel: 2 });
    for (const bad of ["mode=fast", "weights=nope", "weights=[1]", "weights=null", 'weights={"x":1}', 'weights={"rel":-1}', 'weights={"rel":"1"}', 'weights={"rrfK":0}', 'weights={"chunkAggregation":"max"}', 'weights={"decayShape":"cubic"}', 'weights={"area":{"dist":-1}}']) {
      const res = await get(`q=pizza&${bad}`);
      expect(res.status, bad).toBe(400);
      expect(res.body.error).toBe("bad_request");
    }
  }, 30_000);

  it("eval mode reads indexVersion", async () => {
    vi.stubEnv("EVAL_MODE", "1");
    const live = (
      await seeded.query("select id, embed_model from index_version where status = 'live'")
    ).rows[0];
    const { status, body } = await get(`q=pizza&indexVersion=${live.id}`);
    expect(status).toBe(200);
    expect(body.indexVersion).toBe(Number(live.id));
    expect(body.results[0].name).toBe("Slice Theory Pizza");
    expect(vi.mocked(search).mock.calls[0][0].indexVersion).toBe(Number(live.id));

    // A version that is built but not live yet (the refresh gate compares it first).
    const building = (
      await seeded.query(
        "insert into index_version (embed_model, dim) values ($1, 384) returning id",
        [live.embed_model],
      )
    ).rows[0].id;
    try {
      const res = await get(`q=pizza&indexVersion=${building}`);
      expect(res.status).toBe(200);
      expect(res.body.indexVersion).toBe(Number(building));
      expect(res.body.results).toEqual([]);
    } finally {
      await seeded.query("delete from index_version where id = $1", [building]);
    }
    for (const bad of ["indexVersion=999999", "indexVersion=abc", "indexVersion=0", "indexVersion=1.5"]) {
      const res = await get(`q=pizza&${bad}`);
      expect(res.status, bad).toBe(400);
      expect(res.body.error).toBe("bad_request");
    }
  }, 30_000);

  it("only eval mode can select an experiment version", async () => {
    const made = (
      await seeded.query(
        "insert into index_version (embed_model, dim, status) values ('arctic-s', 384, 'experiment') returning id",
      )
    ).rows[0].id;
    try {
      vi.stubEnv("EVAL_MODE", "");
      const prod = await get(`q=pizza&indexVersion=${made}`);
      expect(prod.status).toBe(200);
      expect(prod.body.indexVersion).not.toBe(Number(made));
      expect(prod.body.results[0].name).toBe("Slice Theory Pizza");
      vi.stubEnv("EVAL_MODE", "1");
      const evalRes = await get(`q=pizza&mode=lexical&indexVersion=${made}`);
      expect(evalRes.status).toBe(200);
      expect(evalRes.body.indexVersion).toBe(Number(made));
      expect(evalRes.body.embedModel).toBe("arctic-s");
    } finally {
      await seeded.query("delete from index_version where id = $1", [made]);
    }
  }, 30_000);

  it("route rejects half a location", async () => {
    const res = await get("q=pizza&lat=42.36");
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: "bad_request", detail: "lat and lon go together" });
    for (const bad of ["lat=abc&lon=1", "lat=91&lon=0", "lat=1e2&lon=0", "lat=0x10&lon=0", "limit=0", "limit=51", "limit=2.5", "city=atlantis"]) {
      expect((await get(`q=pizza&${bad}`)).status, bad).toBe(400);
    }
    expect((await get("")).status).toBe(400); // no q at all
    expect((await get(`q=${"a".repeat(MAX_Q_CHARS + 1)}`)).status).toBe(400);
    expect(vi.mocked(search).mock.calls.every((c) => c[0].q === "pizza")).toBe(true);
  });

  it("route returns 503 when no version is live", async () => {
    state.db = empty;
    expect(await get("q=pizza")).toEqual({ status: 503, body: { error: "index_not_ready" } });
  });

  it("blank q and blank location are not errors", async () => {
    const res = await get("q=%20%20&lat=&lon=&city=");
    expect(res.status).toBe(200);
    expect(res.body.reason).toBe("empty_query");
  });

  it("route hides internal errors", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(search).mockRejectedValueOnce(new Error("connection lost"));
    expect(await get("q=pizza")).toEqual({ status: 500, body: { error: "internal" } });
    expect(logged).toHaveBeenCalledWith("search failed:", "connection lost");
    logged.mockRestore();
  });

  it("location and limit reach search()", async () => {
    const { status, body } = await get("q=vegan+burger&lat=42.3588&lon=-71.0578&limit=2");
    expect(status).toBe(200);
    expect(body.results.length).toBeLessThanOrEqual(2);
    expect(body.results[0].distanceKm).toBeGreaterThan(2);
    expect(vi.mocked(search).mock.calls[0][0]).toMatchObject({ lat: 42.3588, lon: -71.0578, limit: 2 });
  }, 30_000);
});
