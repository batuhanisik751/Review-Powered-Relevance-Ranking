import { describe, expect, it } from "vitest";

import { WEIGHTS } from "./config";
import { decay, rerank, rrf } from "./rank";
import type { Candidate, ParsedQuery } from "./types";

const facts = { lat: 42.36, lon: -71.06, attributes: {}, rating: null };

function cand(placeId: number, rank: number, source: Candidate["source"] = "lexical"): Candidate {
  return { placeId, rank, source, score: 1 / rank, bestChunkId: placeId * 10 + rank, place: facts };
}

const pq: ParsedQuery = {
  matchText: "pizza",
  city: null,
  unsupportedPlace: null,
  attributes: new Set(),
  nearMe: false,
};

describe("rank", () => {
  it("rrf normalizes to 0..1", () => {
    const lexical = [cand(1, 1), cand(2, 2), cand(3, 3)];
    const dense = [cand(1, 1, "dense"), cand(4, 2, "dense")];
    const scores = rrf([lexical, dense]);
    expect(scores.get(1)).toBeCloseTo(1, 12); // first in both lists
    expect(scores.get(4)).toBeLessThan(0.5); // second in one list only
    for (const s of scores.values()) {
      expect(s).toBeGreaterThan(0);
      expect(s).toBeLessThanOrEqual(1);
    }
    expect(rrf([lexical]).get(1)).toBeCloseTo(1, 12);
    expect(rrf([]).size).toBe(0);
  });

  it("decay is 1 inside the free radius", () => {
    expect(decay(0, WEIGHTS)).toBe(1);
    expect(decay(WEIGHTS.freeRadiusKm, WEIGHTS)).toBe(1);
    expect(decay(WEIGHTS.freeRadiusKm + 1, WEIGHTS)).toBeCloseTo(Math.exp(-WEIGHTS.decayPerKm), 12);
    expect(decay(30, WEIGHTS)).toBeLessThan(decay(10, WEIGHTS));
  });

  it("rerank breaks ties by id", () => {
    // Each place is first in one list: equal relevance, same spot, so equal scores.
    const a = rerank([[cand(7, 1)], [cand(3, 1, "dense")]], pq, null, WEIGHTS);
    const b = rerank([[cand(3, 1)], [cand(7, 1, "dense")]], pq, null, WEIGHTS);
    expect(a.map((r) => r.placeId)).toEqual([3, 7]);
    expect(b.map((r) => r.placeId)).toEqual([3, 7]);
    expect(a[0].score).toBe(a[1].score);
  });

  it("rerank without a location leaves distance out", () => {
    const [r] = rerank([[cand(1, 1)]], pq, null, WEIGHTS);
    expect(r.distanceKm).toBeNull();
    expect(r.scoreParts.distance).toBe(0);
    expect(r.score).toBeCloseTo(WEIGHTS.rel, 12);
  });

  it("rerank counts the requested attributes a place has", () => {
    const withWifi = { ...cand(1, 1), place: { ...facts, attributes: { wifi: true, vegan: false } } };
    const ask: ParsedQuery = { ...pq, attributes: new Set(["wifi", "vegan"]) };
    const [r] = rerank([[withWifi]], ask, { lat: 42.36, lon: -71.06 }, WEIGHTS);
    expect(r.scoreParts.attributes).toBe(0.5);
    expect(r.scoreParts.distance).toBe(1);
    expect(r.chunkIds).toEqual([withWifi.bestChunkId]);
  });
});
