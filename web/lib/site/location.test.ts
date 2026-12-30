import { afterEach, describe, expect, it, vi } from "vitest";

import type { SiteSearch } from "./data";
import {
  LOCATION_TIMEOUT_MS,
  type LocationEvent,
  type LocationState,
  locationReducer,
  locationStatus,
  searchAgain,
  searchNearMe,
} from "./location";

const RESTING = "Search is resting. Try again in a moment.";

function answer(keys: string[], total = 40): SiteSearch {
  return {
    query: "pizza",
    parsed: { matchText: "pizza", city: "boston", area: null, station: null, attributes: [], nearMe: false },
    filters: [],
    openAt: null,
    prefer: null,
    scoring: { max: 1.25, distance: true, features: false },
    results: keys.map((key, i) => ({
      placeId: i,
      score: 1,
      scoreParts: { relevance: 1, distance: 1, rating: 0, attributes: 0 },
      evidence: [],
      distanceKm: 0.4,
      key,
      name: key,
      categories: [],
      address: "",
      lat: 42.36,
      lon: -71.06,
      attributes: [],
      missing: {},
      hours: null,
      sources: ["osm"],
      voteToken: "t".repeat(22),
    })),
    total,
    hints: [],
    indexVersion: 6,
    embedModel: "minilm",
    dataAsOf: {},
    supportedCities: [{ slug: "boston", name: "Boston" }],
  };
}

// A browser's geolocation that answers with a position, or with an error code
// (1 permission denied, 2 unavailable, 3 timeout), or never.
function geo(outcome: { lat: number; lon: number } | 1 | 2 | 3 | "never") {
  const calls: PositionOptions[] = [];
  return {
    calls,
    getCurrentPosition(ok: PositionCallback, fail?: PositionErrorCallback | null, opts?: PositionOptions) {
      calls.push(opts ?? {});
      if (outcome === "never") return;
      if (typeof outcome === "number") fail?.({ code: outcome, message: "" } as GeolocationPositionError);
      else ok({ coords: { latitude: outcome.lat, longitude: outcome.lon } } as GeolocationPosition);
    },
  };
}

function run(start: LocationState = { kind: "idle" }) {
  const events: LocationEvent[] = [];
  let state = start;
  const dispatch = (e: LocationEvent) => {
    events.push(e);
    state = locationReducer(state, e);
  };
  return { events, dispatch, state: () => state };
}

function stubFetch(status: number, body: unknown) {
  const fetch = vi.fn(async () => new Response(JSON.stringify(body), { status }));
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("locationReducer", () => {
  it("idle → locating → searching → done", () => {
    let s: LocationState = { kind: "idle" };
    s = locationReducer(s, { type: "start" });
    expect(s).toEqual({ kind: "locating" });
    s = locationReducer(s, { type: "position" });
    expect(s).toEqual({ kind: "searching" });
    const res = answer(["a"]);
    s = locationReducer(s, { type: "result", res });
    expect(s).toEqual({ kind: "done", res });
  });

  it("locationReducer times out", () => {
    expect(locationReducer({ kind: "locating" }, { type: "timeout" })).toEqual({ kind: "unavailable" });
  });

  it("starts over for a new page, and ignores what the old one was waiting for", () => {
    for (const s of [{ kind: "searching" }, { kind: "done", res: answer(["a"]), filtering: true }] as LocationState[]) {
      const idle = locationReducer(s, { type: "reset" });
      expect(idle).toEqual({ kind: "idle" });
      expect(locationReducer(idle, { type: "result", res: answer(["b"]) })).toBe(idle);
    }
  });

  it("ignores a late position once the search gave up", () => {
    expect(locationReducer({ kind: "unavailable" }, { type: "position" })).toEqual({ kind: "unavailable" });
  });

  it("more results append, without repeating a place", () => {
    let s: LocationState = { kind: "done", res: answer(["a", "b"]) };
    s = locationReducer(s, { type: "more" });
    expect(s).toMatchObject({ kind: "done", loadingMore: true });
    s = locationReducer(s, { type: "result", res: answer(["b", "c"]) });
    if (s.kind !== "done") throw new Error(s.kind);
    expect(s.res.results.map((r) => r.key)).toEqual(["a", "b", "c"]);
    expect(s.loadingMore).toBeFalsy();
  });

  it("more results of a list of places open now keep the time the list was first for (decision F.36)", () => {
    const first = { ...answer(["a"]), openAt: 720 };
    const s = locationReducer({ kind: "done", res: first, loadingMore: true }, { type: "result", res: { ...answer(["b"]), openAt: 735 } });
    expect(s).toMatchObject({ kind: "done", res: { openAt: 720, results: [{ key: "a" }, { key: "b" }] } });
  });

  it("other filters replace the results, which stay until then (decision F.30)", () => {
    const old = answer(["a", "b"]);
    let s: LocationState = { kind: "done", res: old, moreError: "offline" };
    s = locationReducer(s, { type: "filter" });
    expect(s).toEqual({ kind: "done", res: old, filtering: true });
    for (const type of ["more", "filter"] as const) expect(locationReducer(s, { type })).toBe(s); // one at a time
    const res = { ...answer(["b"], 1), filters: ["wifi"] };
    expect(locationReducer(s, { type: "result", res })).toEqual({ kind: "done", res });
  });

  it("filters wait for the next page to load, and a failed filter keeps the results and says why", () => {
    const loading: LocationState = { kind: "done", res: answer(["a"]), loadingMore: true };
    expect(locationReducer(loading, { type: "filter" })).toBe(loading);
    const s = locationReducer(
      { kind: "done", res: answer(["a"]), filtering: true },
      { type: "error", code: "db_unavailable", message: "The database is waking up." },
    );
    expect(s).toEqual({ kind: "done", res: answer(["a"]), filterError: RESTING });
    expect(locationStatus(s, null)).toBe(RESTING);
  });

  it("a failed 'more' keeps the results and says why", () => {
    const s = locationReducer(
      { kind: "done", res: answer(["a"]), loadingMore: true },
      { type: "error", code: "network", message: "offline" },
    );
    expect(s).toMatchObject({ kind: "done", moreError: "offline", loadingMore: false });
  });
});

describe("searchNearMe", () => {
  it("posts the position once and ends in done", async () => {
    const fetch = stubFetch(200, answer(["a"]));
    const g = geo({ lat: 42.35, lon: -71.06 });
    const r = run();
    const coords = await searchNearMe({ q: "pizza", city: "boston", has: ["wifi"], open: true }, r.dispatch, { geolocation: g });
    expect(r.state().kind).toBe("done");
    const body = JSON.parse(String((fetch.mock.calls[0] as unknown as [string, RequestInit])[1].body));
    expect(body.has).toEqual(["wifi"]);
    expect(coords).toEqual({ lat: 42.35, lon: -71.06 });
    expect(g.calls).toEqual([{ timeout: LOCATION_TIMEOUT_MS, maximumAge: 0 }]);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("denied ends in denied with no request", async () => {
    const fetch = stubFetch(200, answer(["a"]));
    const r = run();
    expect(await searchNearMe({ q: "pizza" }, r.dispatch, { geolocation: geo(1) })).toBeNull();
    expect(r.state()).toEqual({ kind: "denied" });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("sends nothing once another search has taken over while the location was being found", async () => {
    const fetch = stubFetch(200, answer(["a"]));
    const r = run();
    const deps = { geolocation: geo({ lat: 1, lon: 2 }), wanted: () => false };
    expect(await searchNearMe({ q: "pizza" }, r.dispatch, deps)).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("no geolocation, or a position that never comes, ends in unavailable", async () => {
    const fetch = stubFetch(200, answer(["a"]));
    const none = run();
    await searchNearMe({ q: "pizza" }, none.dispatch, { geolocation: undefined });
    expect(none.state()).toEqual({ kind: "unavailable" });

    vi.useFakeTimers();
    const hung = run();
    const done = searchNearMe({ q: "pizza" }, hung.dispatch, { geolocation: geo("never") });
    await vi.advanceTimersByTimeAsync(LOCATION_TIMEOUT_MS);
    await done;
    expect(hung.state()).toEqual({ kind: "unavailable" });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("a 503 gives failed with the resting message", async () => {
    stubFetch(503, { error: { code: "db_unavailable", message: "The database is waking up." } });
    const r = run();
    await searchNearMe({ q: "pizza" }, r.dispatch, { geolocation: geo({ lat: 42.35, lon: -71.06 }) });
    expect(r.state()).toEqual({ kind: "failed", message: RESTING });
  });

  it("nothing is written to storage", async () => {
    const setItem = vi.fn();
    const cookie = vi.fn();
    vi.stubGlobal("localStorage", { setItem, getItem: vi.fn(), removeItem: vi.fn() });
    vi.stubGlobal("sessionStorage", { setItem, getItem: vi.fn(), removeItem: vi.fn() });
    const doc = {};
    Object.defineProperty(doc, "cookie", { set: cookie, get: () => "" });
    vi.stubGlobal("document", doc);
    stubFetch(200, answer(["a"]));
    const r = run();
    const coords = await searchNearMe({ q: "pizza" }, r.dispatch, { geolocation: geo({ lat: 42.35, lon: -71.06 }) });
    r.dispatch({ type: "more" });
    await searchAgain({ q: "pizza", has: [], open: false, offset: 1 }, coords!, r.dispatch);
    expect(setItem).not.toHaveBeenCalled();
    expect(cookie).not.toHaveBeenCalled();
  });

  it("searchAgain posts the next offset with the same position", async () => {
    const fetch = stubFetch(200, answer(["b"]));
    const r = run({ kind: "done", res: answer(["a"]), loadingMore: true });
    await searchAgain({ q: "pizza", city: "boston", has: ["wifi"], open: true, offset: 20 }, { lat: 1, lon: 2 }, r.dispatch);
    const body = JSON.parse(String((fetch.mock.calls[0] as unknown as [string, RequestInit])[1].body));
    expect(body).toMatchObject({ q: "pizza", city: "boston", has: ["wifi"], open: "now", lat: 1, lon: 2, offset: 20 });
    expect(r.state()).toMatchObject({ kind: "done" });
  });

  it("sends how much being close matters, and says whether the search worked (decision F.39)", async () => {
    const fetch = stubFetch(200, answer(["a"]));
    const bodies = () => fetch.mock.calls.map((c) => JSON.parse(String((c as unknown as [string, RequestInit])[1].body)));
    const r = run();
    const at = await searchNearMe({ q: "pizza", prefer: "closest" }, r.dispatch, { geolocation: geo({ lat: 1, lon: 2 }) });
    expect(await searchAgain({ q: "pizza", has: [], open: false, prefer: "balanced" }, at!, r.dispatch)).toBe(true);
    expect(await searchAgain({ q: "pizza", has: [], open: false }, at!, r.dispatch)).toBe(true);
    expect(bodies().map((b) => b.prefer)).toEqual(["closest", "balanced", undefined]);
    expect(bodies()[2]).not.toHaveProperty("prefer");
    stubFetch(503, { error: { code: "db_unavailable", message: "The database is waking up." } });
    expect(await searchAgain({ q: "pizza", has: [], open: false }, at!, r.dispatch)).toBe(false);
  });
});

describe("locationStatus", () => {
  it("says the results are for the whole city when the query names no area", () => {
    expect(locationStatus({ kind: "denied" }, null)).toBe(
      "Location is off, so these results are for the whole city. Distances are hidden.",
    );
    expect(locationStatus({ kind: "unavailable" }, null)).toBe(locationStatus({ kind: "denied" }, null));
  });

  it("keeps the named area's results and distances when location is off", () => {
    expect(locationStatus({ kind: "denied" }, "chinatown")).toBe(
      "Location is off, so these results stay around the area you named.",
    );
  });

  it("names the filters on, and says so when nothing is left", () => {
    const res = { ...answer(["a"]), filters: ["vegan", "wifi"] };
    expect(locationStatus({ kind: "done", res }, null)).toBe(
      "These results now use your location, only places listed with vegan options and wifi.",
    );
    expect(locationStatus({ kind: "done", res: answer(["a"]) }, null)).toBe("These results now use your location.");
    expect(locationStatus({ kind: "done", res, filtering: true }, null)).toBe("Searching near you…");
    const message = "Nothing listed with wifi matched. Take off a filter, or try other words.";
    const none: SiteSearch = { ...answer([], 0), filters: ["wifi"], notice: { code: "no_matches", message } };
    expect(locationStatus({ kind: "done", res: none }, null)).toBe(message);
  });

  it("says how much being close counts, before the filters", () => {
    const said = (res: Partial<SiteSearch>) => locationStatus({ kind: "done", res: { ...answer(["a"]), ...res } }, null);
    expect(said({ prefer: "closest" })).toBe("These results now use your location, nearby places first.");
    expect(said({ prefer: "balanced", filters: ["wifi"] })).toBe(
      "These results now use your location, nearby places count more, only places listed with wifi.",
    );
    expect(said({ prefer: undefined })).toBe("These results now use your location."); // from an older deploy
    expect(said({ hints: ["location_outside_city"] })).toBe(
      "These results now use your location, which is far from every place here.",
    );
  });

  it("says what is happening while it works", () => {
    expect(locationStatus({ kind: "idle" }, null)).toBe("");
    expect(locationStatus({ kind: "locating" }, null)).toBe("Finding your location…");
    expect(locationStatus({ kind: "searching" }, null)).toBe("Searching near you…");
    expect(locationStatus({ kind: "failed", message: "x" }, null)).toBe("x");
  });
});
