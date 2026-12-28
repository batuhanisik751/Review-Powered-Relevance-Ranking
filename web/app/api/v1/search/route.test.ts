import { NextRequest } from "next/server";
import type { Pool } from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, inject, it, vi } from "vitest";

import { CDN_FIVE_MIN, CDN_HOUR, CDN_MINUTE, NO_STORE } from "@/lib/api/cache";
import { MAX_Q_CHARS } from "@/lib/api/schemas";
import { voteToken } from "@/lib/api/vote";
import { createPool } from "@/lib/db";
import { MAX_WINDOW } from "@/lib/search/limits";
import { search } from "@/lib/search/search";

import { GET, POST } from "./route";

// The real search() on the seeded test database, wrapped so tests can see what the route
// passed it, point it at the empty database, or make the query embedding fail.
const state = vi.hoisted(() => ({
  db: null as Pool | null,
  embed: undefined as undefined | ((text: string, model: string) => Promise<Float32Array>),
}));
vi.mock("@/lib/db", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/db")>();
  return { ...real, getPool: () => state.db ?? real.getPool() };
});
vi.mock("@/lib/search/search", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/search/search")>();
  return {
    ...real,
    search: vi.fn((req) => real.search(req, { db: state.db!, ...(state.embed ? { embed: state.embed } : {}) })),
  };
});

let seeded: Pool;
let empty: Pool;

beforeAll(() => {
  seeded = createPool(inject("databaseUrl"));
  empty = createPool(inject("emptyDatabaseUrl"));
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  vi.mocked(search).mockClear();
  state.db = seeded;
  state.embed = undefined;
});

afterAll(async () => {
  await Promise.all([seeded.end(), empty.end()]);
});

type Answer = { status: number; cache: string | null; headers: Headers; body: any }; // eslint-disable-line @typescript-eslint/no-explicit-any

async function answer(res: Response): Promise<Answer> {
  return { status: res.status, cache: res.headers.get("cache-control"), headers: res.headers, body: await res.json() };
}

async function get(query: string): Promise<Answer> {
  state.db ??= seeded;
  return answer(await GET(new NextRequest(`http://localhost/api/v1/search?${query}`)));
}

async function post(body: unknown, opts: { type?: string; raw?: string } = {}): Promise<Answer> {
  state.db ??= seeded;
  const request = new NextRequest("http://localhost/api/v1/search", {
    method: "POST",
    headers: { "content-type": opts.type ?? "application/json" },
    body: opts.raw ?? JSON.stringify(body),
  });
  return answer(await POST(request));
}

function expectError(a: Answer, status: number, code: string, label = "") {
  expect(a.status, label).toBe(status);
  expect(a.cache, label).toBe(NO_STORE);
  expect(Object.keys(a.body), label).toEqual(["error"]);
  expect(a.body.error.code, label).toBe(code);
  expect(typeof a.body.error.message, label).toBe("string");
}

const center = { lat: 42.3588336, lon: -71.0578303 };
const weights = encodeURIComponent(JSON.stringify({ dist: 0, rel: 2 }));

describe("GET /api/v1/search", () => {
  it("a keyword-only answer is cached for 5 minutes, so full search is soon back", async () => {
    // A spent budget or a model that can't load: either way the answer is degraded, and
    // must not outlive the cause by an hour.
    state.embed = () => Promise.reject(new Error("model files missing"));
    const degraded = await get("q=slice+pizza");
    expect(degraded.status).toBe(200);
    expect(degraded.body.hints).toContain("lexical_only");
    expect(degraded.cache).toBe(CDN_FIVE_MIN);
    state.embed = undefined;
    expect((await get("q=slice+pizza")).cache).toBe(CDN_HOUR);
  });

  it("production refuses eval params in a URL and ignores them in a body", async () => {
    vi.stubEnv("EVAL_MODE", "");
    for (const query of ["q=pizza&mode=dense", `q=pizza&weights=${weights}`, "q=pizza&indexVersion=999999"]) {
      expectError(await get(query), 422, "validation_failed", query);
    }
    expect(search).not.toHaveBeenCalled();
    expect((await post({ q: "pizza", mode: "dense", weights: { rel: 2 }, indexVersion: 999999 })).status).toBe(200);
    const req = vi.mocked(search).mock.calls[0][0];
    expect(req.mode).toBeUndefined();
    expect(req.weights).toBeUndefined();
    expect(req.indexVersion).toBeUndefined();
    // Malformed eval fields in a body are ignored too, not errors.
    expect((await post({ q: "pizza", mode: "fast", weights: "nope", indexVersion: -1 })).status).toBe(200);
  }, 30_000);

  it("unknown or repeated URL parameters give 422, so one search has one URL", async () => {
    for (const query of ["q=pizza&foo=bar", "q=pizza&_=1", "q=pizza&q=tacos", "q=pizza&limit=5&limit=6", "q=pizza&City=boston"]) {
      expectError(await get(query), 422, "validation_failed", query);
    }
    expect((await get("q=pizza&foo=bar")).body.error.message).toContain('"foo"');
    // Other spellings of a location are still a location in the URL.
    for (const query of ["q=pizza&latitude=42.3&longitude=-71", "q=pizza&LAT=42.36", "q=pizza&lng=-71", "q=pizza&Radius_KM=2"]) {
      expectError(await get(query), 422, "location_in_url", query);
    }
    expect(search).not.toHaveBeenCalled();
  });

  it("has keeps only places with the features, by GET and by POST (decision F.30)", async () => {
    const byGet = await get("q=cafe+or+pizza&has=wifi,outdoor_seating");
    expect(byGet.body.results.map((r: { name: string }) => r.name)).toEqual(["Corner Byte Cafe"]);
    expect(byGet.body.filters).toEqual(["outdoor_seating", "wifi"]);
    expect(byGet.cache).toBe(CDN_HOUR);
    const byPost = await post({ q: "cafe or pizza", has: ["wifi"], ...center });
    expect(byPost.body.results.map((r: { name: string }) => r.name)).toEqual(["Corner Byte Cafe"]);
    for (const none of [await get("q=pizza&has="), await post({ q: "pizza", has: null }), await post({ q: "pizza", has: [] })]) {
      expect(none.status).toBe(200);
      expect(none.body.filters).toEqual([]);
    }
  }, 30_000);

  it("prefer ranks close places higher, from a location in a POST body only (decision F.39)", async () => {
    for (const prefer of ["balanced", "closest"]) {
      const { status, body } = await post({ q: "cafe or pizza", ...center, prefer });
      expect(status).toBe(200);
      expect(body.prefer).toBe(prefer);
      expect(body.results.length).toBeGreaterThan(0);
    }
    for (const req of [{ q: "cafe", ...center }, { q: "cafe", ...center, prefer: null }, { q: "cafe in charlestown", ...center, prefer: "closest" }]) {
      expect((await post(req)).body.prefer, JSON.stringify(req)).toBeNull();
    }
    expect((await get("q=cafe")).body.prefer).toBeNull();
    for (const wrong of [{ q: "cafe", prefer: "closest" }, { q: "cafe", ...center, prefer: "nearest" }, { q: "cafe", ...center, prefer: 1 }]) {
      const res = await post(wrong);
      expectError(res, 422, "validation_failed");
      expect(res.body.error.message, JSON.stringify(wrong)).toContain("prefer");
    }
    expectError(await get("q=cafe&prefer=closest"), 422, "validation_failed");
  }, 30_000);

  it("open=now keeps only places known to be open, by GET and by POST (decision F.36)", async () => {
    // The seed's burger bar never closes; the noodle house's hours aren't understood.
    for (const { status, body } of [await get("q=burger+or+noodles&open=now"), await post({ q: "burger or noodles", open: "now" })]) {
      expect(status).toBe(200);
      expect(body.openAt % 15).toBe(0);
      const names = body.results.map((r: { name: string }) => r.name);
      expect(names).toContain("Green Patty Burger Bar");
      expect(names).not.toContain("Long Thread Noodle House");
      for (const r of body.results) expect(r.hours, r.name).not.toBeNull();
    }
    for (const { body } of [await get("q=burger&open="), await post({ q: "burger", open: null }), await get("q=burger")]) {
      expect(body.openAt).toBeNull();
    }
  });

  it("another value of open gives 422", async () => {
    for (const wrong of [await get("q=burger&open=NOW"), await get("q=burger&open=1200"), await post({ q: "burger", open: true })]) {
      expectError(wrong, 422, "validation_failed");
      expect(wrong.body.error.message).toContain('open takes only "now"');
    }
    expectError(await get("q=burger&open=now&open=now"), 422, "validation_failed");
  });

  it("an answer about now is cached for a minute only", async () => {
    expect((await get("q=burger&open=now")).cache).toBe(CDN_MINUTE);
  });

  it("a feature that doesn't exist, or has of the wrong kind, gives 422", async () => {
    const unknown = await get("q=pizza&has=wifi,parking");
    expectError(unknown, 422, "validation_failed");
    expect(unknown.body.error.message).toContain('unknown feature "parking"; has takes any of: delivery,');
    expectError(await get("q=pizza&has=wifi&has=vegan"), 422, "validation_failed");
    for (const has of ["wifi", [1], { wifi: true }, ["nope"]]) {
      expectError(await post({ q: "pizza", has }), 422, "validation_failed", JSON.stringify(has));
    }
  });

  it("a negative limit or offset names the allowed range", async () => {
    expect((await get("q=pizza&limit=-1")).body.error.message).toContain("from 1 to 50");
    expect((await get("q=pizza&offset=-1")).body.error.message).toContain("0 or more");
  });

  it("eval mode accepts mode and weights", async () => {
    vi.stubEnv("EVAL_MODE", "1");
    const { status, body, cache } = await get(`q=pizza&mode=lexical&weights=${weights}`);
    expect(status).toBe(200);
    expect(cache).toBe(NO_STORE); // eval answers are never cached
    expect(body.results[0].name).toBe("Slice Theory Pizza");
    const req = vi.mocked(search).mock.calls[0][0];
    expect(req.mode).toBe("lexical");
    expect(req.weights).toEqual({ dist: 0, rel: 2 });
    const posted = await post({ q: "pizza", lat: center.lat, lon: center.lon, mode: "lexical", weights: { rel: 2 } });
    expect(posted.status).toBe(200);
    expect(vi.mocked(search).mock.calls.at(-1)![0]).toMatchObject({ mode: "lexical", weights: { rel: 2 } });
    for (const bad of ["mode=fast", "weights=nope", "weights=[1]", "weights=null", 'weights={"x":1}', 'weights={"rel":-1}', 'weights={"rel":"1"}', 'weights={"rrfK":0}', 'weights={"chunkAggregation":"max"}', 'weights={"decayShape":"cubic"}', 'weights={"area":{"dist":-1}}']) {
      expectError(await get(`q=pizza&${bad}`), 422, "validation_failed", bad);
    }
    expectError(await post({ q: "pizza", weights: [1] }), 422, "validation_failed");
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
      expectError(await get(`q=pizza&${bad}`), 422, "validation_failed", bad);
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
      expectError(await get(`q=pizza&indexVersion=${made}`), 422, "validation_failed");
      const prod = await post({ q: "pizza", indexVersion: Number(made) });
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

  it("the answer has the query, what was understood, and the total", async () => {
    const { status, body } = await get("q=vegan+burger+in+charlestown");
    expect(status).toBe(200);
    expect(body.query).toBe("vegan burger in charlestown");
    expect(body.parsed).toMatchObject({ matchText: "vegan burger", area: "charlestown", city: "boston" });
    expect(body.total).toBe(body.results.length);
    expect(body.hints).toEqual([]);
    expect(body).not.toHaveProperty("notices");
    expect(body).not.toHaveProperty("reason");
  }, 30_000);

  it("each result carries its visitors' rating summary, by GET and by POST (decision F.25)", async () => {
    // So the "Use my location" list needs no second request naming the places near the visitor.
    for (const a of [await get("q=slice+pizza"), await post({ q: "slice pizza", lat: 42.36, lon: -71.06 })]) {
      expect(a.status).toBe(200);
      expect(a.body.results.length).toBeGreaterThan(0);
      for (const r of a.body.results) expect(r.visitorRating).toEqual({ count: 0, average: null });
    }
  });

  it("each result carries the token a vote on it needs", async () => {
    const { body } = await get("q=%20pizza");
    expect(body.results.length).toBeGreaterThan(0);
    for (const r of body.results) expect(r.voteToken).toBe(voteToken("pizza", r.key));
  });

  it("a GET with lat or lon gives location_in_url", async () => {
    for (const where of ["lat=42.36&lon=-71.05", "lat=42.36", "lon=-71.05", "radius_km=2"]) {
      expectError(await get(`q=pizza&${where}`), 422, "location_in_url", where);
    }
    expect(search).not.toHaveBeenCalled();
    // Blank fields carry no location (a form with nothing filled in).
    expect((await get("q=pizza&lat=&lon=&radius_km=&city=&limit=")).status).toBe(200);
  }, 30_000);

  it("limit=500 gives 422", async () => {
    expectError(await get("q=pizza&limit=500"), 422, "validation_failed");
    for (const bad of ["limit=0", "limit=51", "limit=2.5", "limit=1e1", "offset=-1", "offset=1.5", "city=atlantis"]) {
      expectError(await get(`q=pizza&${bad}`), 422, "validation_failed", bad);
    }
  });

  it("q over 200 characters or blank gives 422", async () => {
    expect(MAX_Q_CHARS).toBe(200);
    for (const q of ["", "%20%20", "a".repeat(201)]) {
      expectError(await get(`q=${q}`), 422, "validation_failed", q);
    }
    expectError(await get("city=boston"), 422, "validation_failed"); // no q at all
    // 200 characters is fine, counted as characters: 200 emoji are 400 UTF-16 units.
    expect((await get(`q=${"a".repeat(200)}`)).status).toBe(200);
    expect((await get(`q=${encodeURIComponent("🍕".repeat(200))}`)).status).toBe(200);
    expectError(await get(`q=${encodeURIComponent("🍕".repeat(201))}`), 422, "validation_failed");
  }, 30_000);

  it("an unsupported city gives 200 with notice.code city_not_covered", async () => {
    const { status, body, cache } = await get("q=pizza+in+san+francisco");
    expect(status).toBe(200);
    expect(cache).toBe(CDN_HOUR);
    expect(body.notice.code).toBe("city_not_covered");
    expect(body.notice.message).toContain("san francisco");
    expect(body.notice.message).toContain("Boston");
    expect(body.results).toEqual([]);
    expect(body.total).toBe(0);
  });

  it("no location means no distanceKm fields and a cache header", async () => {
    const { status, body, cache } = await get("q=food+restaurant+cafe+bar");
    expect(status).toBe(200);
    expect(cache).toBe(CDN_HOUR);
    expect(body.results.length).toBeGreaterThan(0);
    for (const r of body.results) expect(r).not.toHaveProperty("distanceKm");
  }, 30_000);

  it("offset pages without overlap", async () => {
    const all = await get("q=food+restaurant+cafe+bar&limit=50");
    const keys = all.body.results.map((r: { key: string }) => r.key);
    expect(keys.length).toBeGreaterThanOrEqual(3);
    expect(all.body.total).toBe(keys.length);
    const paged: string[] = [];
    for (let offset = 0; offset < keys.length; offset += 2) {
      const page = await get(`q=food+restaurant+cafe+bar&limit=2&offset=${offset}`);
      expect(page.body.total).toBe(keys.length);
      paged.push(...page.body.results.map((r: { key: string }) => r.key));
    }
    expect(paged).toEqual(keys);
  }, 30_000);

  it("paging past the end is empty, not an error", async () => {
    const all = await get("q=food+restaurant+cafe+bar&limit=50");
    const past = await get(`q=food+restaurant+cafe+bar&limit=2&offset=${MAX_WINDOW - 2}`);
    expect(past.status).toBe(200);
    expect(past.body.results).toEqual([]);
    expect(past.body.total).toBe(all.body.total);
    expect(past.body).not.toHaveProperty("notice"); // there were matches, just not this far
    const over = await get(`q=food+restaurant+cafe+bar&limit=2&offset=${MAX_WINDOW - 1}`);
    expectError(over, 422, "validation_failed");
    expect(over.body.error.message).toContain(String(MAX_WINDOW));
  }, 30_000);

  it("only successful public GETs are cached", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect((await get("q=pizza")).cache).toBe(CDN_HOUR);
    expect((await get("q=pizza&limit=0")).cache).toBe(NO_STORE); // an error
    expect((await post({ q: "pizza" })).cache).toBe(NO_STORE); // a POST
    state.db = empty;
    expect((await get("q=pizza")).cache).toBe(NO_STORE); // 503
    state.db = seeded;
  }, 30_000);

  it("odd input never gives a 500", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const gets = [
      "q=%F0%9F%8D%95+pizza", // emoji
      "q=" + encodeURIComponent("بيتزا"), // right-to-left
      "q=%00pizza%07", // control characters
      "q=%E0%A4", // broken UTF-8
      "q=pizza&q=tacos",
      "q=pizza&city=%00",
      "q=pizza&limit=%20",
      "q=pizza&offset=99999999999999999999",
    ];
    for (const query of gets) {
      const a = await get(query);
      expect([200, 400, 422], query).toContain(a.status);
      if (a.status !== 200) expect(Object.keys(a.body), query).toEqual(["error"]);
    }
    let deep: unknown = "pizza";
    for (let i = 0; i < 500; i++) deep = { q: deep };
    const posts: [unknown, { type?: string; raw?: string }, number][] = [
      [null, { raw: "not json" }, 400],
      [null, { raw: "" }, 400],
      [null, { raw: "null" }, 422],
      [null, { raw: "[]" }, 422],
      [null, { raw: '{"q": "pizza", "lat": 1e400, "lon": 0}' }, 422],
      [{ q: { $gt: "" } }, {}, 422],
      [deep, {}, 422],
      [{ q: "pizza", lat: "42.3", lon: "-71" }, {}, 422],
      [{ q: "a".repeat(10_000) }, {}, 400],
      [{ q: "pizza" }, { type: "text/plain" }, 400],
      [{ q: "pizza" }, { type: "application/x-www-form-urlencoded" }, 400],
      [{ q: "\u0000pizza", lat: 42.36, lon: -71.05 }, {}, 200],
    ];
    for (const [body, opts, status] of posts) {
      const a = await post(body, opts);
      const label = opts.raw ?? JSON.stringify(body).slice(0, 40);
      expect(a.status, label).toBe(status);
      if (status !== 200) expectError(a, status, status === 400 ? "bad_request" : "validation_failed", label);
    }
  }, 60_000);
});

describe("POST /api/v1/search", () => {
  it("a body that isn't UTF-8 gives 400", async () => {
    const bytes = new Uint8Array([...Buffer.from('{"q": "caf'), 0xe9, ...Buffer.from('"}')]); // Latin-1 é
    const request = new NextRequest("http://localhost/api/v1/search", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: bytes,
    });
    const a = await answer(await POST(request));
    expectError(a, 400, "bad_request");
    expect(a.body.error.message).toContain("UTF-8");
    expect(search).not.toHaveBeenCalled();
  });

  it("null optional fields count as absent", async () => {
    const nulls = { city: null, lat: null, lon: null, radius_km: null, limit: null, offset: null };
    const a = await post({ q: "pizza", ...nulls });
    expect(a.status).toBe(200);
    expect(a.body.results[0].name).toBe("Slice Theory Pizza");
    expect(vi.mocked(search).mock.calls[0][0]).toEqual({ q: "pizza" });
  }, 30_000);

  it("lat without lon gives 422", async () => {
    const a = await post({ q: "pizza", lat: 42.36 });
    expectError(a, 422, "validation_failed");
    expect(a.body.error.message).toBe("lat and lon go together");
    for (const bad of [{ lat: 91, lon: 0 }, { lat: 0, lon: 181 }, { lat: 0, lon: 0, limit: 500 }]) {
      expectError(await post({ q: "pizza", ...bad }), 422, "validation_failed", JSON.stringify(bad));
    }
  });

  it("a request with location has Cache-Control: no-store", async () => {
    const { status, body, cache } = await post({ q: "vegan burger", lat: center.lat, lon: center.lon, limit: 2 });
    expect(status).toBe(200);
    expect(cache).toBe(NO_STORE);
    expect(body.results.length).toBeLessThanOrEqual(2);
    expect(body.results[0].distanceKm).toBeGreaterThan(2);
    expect(vi.mocked(search).mock.calls[0][0]).toMatchObject({ lat: center.lat, lon: center.lon, limit: 2 });
  }, 30_000);

  it("radius_km drops places farther away", async () => {
    const all = await post({ q: "food restaurant cafe bar", lat: center.lat, lon: center.lon, limit: 50 });
    const dists: { key: string; distanceKm: number }[] = all.body.results;
    expect(dists.some((r) => r.distanceKm <= 2)).toBe(true);
    expect(dists.some((r) => r.distanceKm > 2)).toBe(true);
    const near = await post({ q: "food restaurant cafe bar", lat: center.lat, lon: center.lon, limit: 50, radius_km: 2 });
    expect(near.status).toBe(200);
    expect(near.body.results.map((r: { key: string }) => r.key)).toEqual(
      dists.filter((r) => r.distanceKm <= 2).map((r) => r.key),
    );
    expect(near.body.total).toBe(near.body.results.length);
    // Nothing that close (every seeded place is over 4 km away): the notice says so.
    const none = await post({ q: "noodles", lat: 42.3, lon: -71.0, radius_km: 0.5 });
    expect(none.body.notice).toEqual({ code: "no_matches", message: expect.stringContaining("0.5 km") });
  }, 30_000);

  it("a location sent twice in the URL is still refused", async () => {
    // Review finding: only the first value was read, so a blank first value hid the second.
    for (const where of ["lat=&lat=42.36&lon=&lon=-71.05", "radius_km=&radius_km=2"]) {
      const a = await get(`q=pizza&${where}`);
      expect(a.status, where).toBe(422);
      expect(a.body.error.code).toBe("location_in_url");
    }
  });

  it("radius_km without a location gives 422", async () => {
    const a = await post({ q: "pizza", radius_km: 2 });
    expectError(a, 422, "validation_failed");
    expect(a.body.error.message).toBe("radius_km needs lat and lon");
    for (const radius of [0.4, 51, "2"]) {
      const b = await post({ q: "pizza", lat: center.lat, lon: center.lon, radius_km: radius });
      expectError(b, 422, "validation_failed", String(radius));
    }
  });

  it("a location never reaches a URL, a log line or the cache", async () => {
    const lat = 42.361145;
    const lon = -71.057083;
    const spies = [
      vi.spyOn(console, "error").mockImplementation(() => {}),
      vi.spyOn(console, "warn").mockImplementation(() => {}),
      vi.spyOn(console, "log").mockImplementation(() => {}),
    ];
    const leaked = (text: string) => text.includes(String(lat)) || text.includes(String(lon));
    const logged = () => spies.flatMap((s) => s.mock.calls.flat().map(String)).join(" ");

    const ok = await post({ q: "pizza", lat, lon });
    expect(ok.status).toBe(200);
    // A database error that quotes the location in its message.
    vi.mocked(search).mockRejectedValueOnce(
      Object.assign(new Error(`invalid input syntax for type double precision: "${lat}"`), { code: "22P02" }),
    );
    const failed = await post({ q: "pizza", lat, lon });
    expect(failed.status).toBe(500);
    for (const a of [ok, failed]) {
      expect(a.cache).toBe(NO_STORE);
      expect(a.headers.get("location")).toBeNull();
      expect(leaked([...a.headers.entries()].flat().join(" "))).toBe(false);
      expect(leaked(JSON.stringify(a.body))).toBe(false);
    }
    // A location sent in the URL is refused before anything runs with it.
    const refused = await get(`q=pizza&lat=${lat}&lon=${lon}`);
    expect(refused.status).toBe(422);
    expect(leaked(JSON.stringify(refused.body))).toBe(false);
    expect(leaked(logged())).toBe(false);
    expect(logged()).toContain("22P02");
  }, 30_000);

  it("db unavailable returns 503 page", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const down = createPool("postgresql://x@127.0.0.1:1/x");
    try {
      const requests = () => [
        GET(new NextRequest("http://localhost/api/v1/search?q=pizza")),
        POST(
          new NextRequest("http://localhost/api/v1/search", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ q: "pizza", lat: center.lat, lon: center.lon }),
          }),
        ),
      ];
      // The database refuses connections; then DATABASE_URL isn't set at all.
      state.db = down;
      const refused = await Promise.all(requests());
      state.db = null;
      vi.stubEnv("DATABASE_URL", "");
      const unset = await Promise.all(requests());
      for (const res of [...refused, ...unset]) {
        const a = await answer(res);
        expectError(a, 503, "db_unavailable");
        expect(a.headers.get("retry-after")).toBe("30");
        expect(a.body.error.message).toMatch(/try again/i);
      }
    } finally {
      await down.end();
    }
  });

  it("route returns 503 when no version is live", async () => {
    state.db = empty;
    expectError(await get("q=pizza"), 503, "index_not_ready");
    expectError(await post({ q: "pizza", lat: center.lat, lon: center.lon }), 503, "index_not_ready");
  });

  it("route hides internal errors", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(search).mockRejectedValueOnce(new Error("connection lost"));
    const a = await get("q=pizza");
    expectError(a, 500, "internal");
    expect(a.body.error.message).not.toContain("connection lost");
    expect(logged.mock.calls.flat().join(" ")).toContain("connection lost");
    expect(logged.mock.calls.flat().join(" ")).not.toContain("pizza");
  });
});
