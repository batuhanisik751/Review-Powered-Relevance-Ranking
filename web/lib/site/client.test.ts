import { afterEach, describe, expect, it, vi } from "vitest";

import { fetchRatings, searchWithLocation, sendVote } from "./client";

type Call = { url: string; init: RequestInit };

function stubFetch(status: number, body: unknown): Call[] {
  const calls: Call[] = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return new Response(status === 204 ? null : JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json" },
    });
  });
  return calls;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("site client", () => {
  it("searchWithLocation posts the location in the body only", async () => {
    const calls = stubFetch(200, { query: "pizza", results: [] });
    const res = await searchWithLocation({ q: "pizza", city: "boston", lat: 42.35, lon: -71.06, offset: 20 });
    expect(res.ok).toBe(true);
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe("/api/v1/search");
    expect(calls[0].url).not.toMatch(/lat|lon/);
    expect(calls[0].init.method).toBe("POST");
    expect(JSON.parse(String(calls[0].init.body))).toEqual({
      q: "pizza",
      city: "boston",
      lat: 42.35,
      lon: -71.06,
      limit: 20,
      offset: 20,
    });
  });

  it("maps a 503 to db_unavailable with the API's message", async () => {
    stubFetch(503, { error: { code: "db_unavailable", message: "Search is resting. Try again in a moment." } });
    expect(await searchWithLocation({ q: "pizza", lat: 42.35, lon: -71.06 })).toEqual({
      ok: false,
      code: "db_unavailable",
      message: "Search is resting. Try again in a moment.",
    });
  });

  it("maps a thrown fetch to network", async () => {
    vi.stubGlobal("fetch", async () => {
      throw new TypeError("Failed to fetch");
    });
    const res = await searchWithLocation({ q: "pizza", lat: 42.35, lon: -71.06 });
    expect(res).toMatchObject({ ok: false, code: "network" });
  });

  it("maps an answer that isn't the API's JSON to internal", async () => {
    vi.stubGlobal("fetch", async () => new Response("<html>", { status: 502 }));
    expect(await searchWithLocation({ q: "pizza", lat: 1, lon: 2 })).toMatchObject({ ok: false, code: "internal" });
  });

  it("maps a 200 whose body isn't JSON to internal instead of throwing", async () => {
    // A captive portal's page, or a body cut short: the caller must get an answer, or
    // "Use my location" stays on "Searching…".
    vi.stubGlobal("fetch", async () => new Response("<html>portal</html>", { status: 200 }));
    expect(await searchWithLocation({ q: "pizza", lat: 1, lon: 2 })).toMatchObject({ ok: false, code: "internal" });
  });

  it("sendVote posts the token and answers ok on 204", async () => {
    const calls = stubFetch(204, null);
    const vote = { q: "pizza", place: "osm:node/1", vote: "up" as const, token: "t".repeat(22) };
    expect(await sendVote(vote)).toEqual({ ok: true, data: null });
    expect(calls[0].url).toBe("/api/v1/feedback");
    expect(JSON.parse(String(calls[0].init.body))).toEqual(vote);
  });

  it("fetchRatings asks for up to 20 places a time and merges the answers", async () => {
    const calls: string[] = [];
    vi.stubGlobal("fetch", async (url: string) => {
      calls.push(url);
      const keys = new URL(url, "http://x").searchParams.getAll("place");
      const ratings = Object.fromEntries(keys.map((k) => [k, { count: 1, average: 5 }]));
      return new Response(JSON.stringify({ ratings }), { status: 200 });
    });
    const keys = Array.from({ length: 25 }, (_, i) => `osm:node/${i}`);
    const got = await fetchRatings(keys);
    expect(calls).toHaveLength(2);
    expect(new URL(calls[0], "http://x").pathname).toBe("/api/v1/ratings");
    expect(new URL(calls[0], "http://x").searchParams.getAll("place")).toHaveLength(20);
    expect(Object.keys(got ?? {})).toHaveLength(25);
  });

  it("fetchRatings is null when any answer fails, and asks nothing for no keys", async () => {
    stubFetch(503, { error: { code: "db_unavailable", message: "x" } });
    expect(await fetchRatings(["osm:node/1"])).toBeNull();
    const calls = stubFetch(200, { ratings: {} });
    expect(await fetchRatings([])).toEqual({});
    expect(calls).toHaveLength(0);
  });

  it("sendVote passes the API's error code on", async () => {
    stubFetch(503, { error: { code: "feedback_full", message: "full" } });
    const res = await sendVote({ q: "pizza", place: "osm:node/1", vote: "down", token: "t" });
    expect(res).toMatchObject({ ok: false, code: "feedback_full" });
  });
});
