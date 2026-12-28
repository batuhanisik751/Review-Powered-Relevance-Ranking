import { afterEach, describe, expect, it, vi } from "vitest";

import { ratingTag } from "@/lib/api/ratings";

import { cachedRatings, cachedSimilar, RATINGS_CACHE_LIFE } from "./cached";

// How rating summaries are kept with the pages (decision F.25). Outside Next, 'use cache' is a
// plain string, so these tests run the function itself and read what it asks of the cache.

const cache = vi.hoisted(() => ({ cacheTag: vi.fn(), cacheLife: vi.fn() }));
vi.mock("next/cache", () => cache);
const data = vi.hoisted(() => ({ loadRatings: vi.fn() }));
vi.mock("./data", async (importOriginal) => ({ ...(await importOriginal<object>()), ...data }));

const similar = vi.hoisted(() => ({ loadSimilar: vi.fn() }));
vi.mock("./similar-data", () => similar);

afterEach(() => {
  vi.clearAllMocks();
});

describe("cachedRatings", () => {
  it("tags the summaries with each place's rating tag, which a new rating expires", async () => {
    data.loadRatings.mockResolvedValue({ "osm:node/1": { count: 0, average: null } });
    const keys = ["osm:node/1", "wikivoyage:Boston/X#A, B"];
    await cachedRatings(keys);
    expect(cache.cacheTag).toHaveBeenCalledWith("live-version", ...keys.map(ratingTag));
  });

  it("keeps them a minute or so, so a server that didn't take the rating catches up soon", async () => {
    // Review finding: Next's own cache tracks tags per server, so expiring a tag on one doesn't
    // reach the others; this bounds how long another shows the old summary.
    data.loadRatings.mockResolvedValue({});
    await cachedRatings(["osm:node/1"]);
    expect(cache.cacheLife).toHaveBeenCalledWith(RATINGS_CACHE_LIFE);
    expect(RATINGS_CACHE_LIFE).toEqual({ stale: 30, revalidate: 60, expire: 300 });
  });

  it("keeps a failed read for minutes, never an hour", async () => {
    data.loadRatings.mockResolvedValue(null);
    expect(await cachedRatings(["osm:node/1"])).toBeNull();
    expect(cache.cacheLife).toHaveBeenCalledWith("minutes");
  });
});

describe("cachedSimilar (decision F.40)", () => {
  it("keeps the places for hours, and a failed read for minutes only", async () => {
    for (const [read, life] of [[[], "hours"], [null, "minutes"]] as const) {
      vi.clearAllMocks();
      similar.loadSimilar.mockResolvedValue(read);
      expect(await cachedSimilar("osm:node/1")).toBe(read);
      expect(cache.cacheTag).toHaveBeenCalledWith("live-version");
      expect(cache.cacheLife.mock.calls).toEqual([[life]]);
    }
  });
});
