import { describe, expect, it } from "vitest";

import { AREA, WEIGHTS, areaRadiusKm } from "./config";
import { haversineKm } from "./geo";
import { DUPLICATE_KM, decay, rerank, rrf } from "./rank";
import type { Candidate, ParsedQuery } from "./types";

const facts = { name: "Test Place", lat: 42.36, lon: -71.06, attributes: {}, rating: null };

function cand(placeId: number, rank: number, source: Candidate["source"] = "lexical"): Candidate {
  const place = { ...facts, name: `Place ${placeId}` };
  return { placeId, rank, source, score: 1 / rank, bestChunkId: placeId * 10 + rank, place };
}

const pq: ParsedQuery = {
  matchText: "pizza",
  city: null,
  area: null,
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

  it("rerank measures distance from a named area", () => {
    const area = { name: "test hood", lat: 42.36, lon: -71.06, radiusKm: 1 };
    const inside = cand(1, 1); // at the area's center
    const out = { ...cand(2, 1, "dense"), place: { ...facts, lat: 42.36 + 2 / 111.32 } }; // 2 km N
    const user = { lat: 42.2, lon: -71.2 }; // far away: the area wins
    const ranked = rerank([[inside], [out]], { ...pq, area }, user, WEIGHTS);
    const byId = new Map(ranked.map((r) => [r.placeId, r]));
    expect(byId.get(1)?.distanceKm).toBeCloseTo(0, 6);
    expect(byId.get(1)?.scoreParts.distance).toBe(1);
    expect(byId.get(2)?.distanceKm).toBeCloseTo(haversineKm(area, out.place), 9);
    // Free within the area's radius, then AREA.decayPerKm: steeper than around a user.
    expect(byId.get(2)?.scoreParts.distance).toBeCloseTo(
      Math.exp(-AREA.decayPerKm * (byId.get(2)!.distanceKm! - 1)),
      9,
    );
    expect(ranked.map((r) => r.placeId)).toEqual([1, 2]);
    // The area's distance weight replaces the weights' one.
    const two = byId.get(2)!;
    expect(two.score).toBeCloseTo(
      WEIGHTS.rel * two.scoreParts.relevance + AREA.dist * two.scoreParts.distance,
      9,
    );
  });

  it("a small or point area gets the point radius", () => {
    expect(areaRadiusKm({ name: "p", lat: 0, lon: 0, radiusKm: null })).toBe(AREA.pointRadiusKm);
    expect(areaRadiusKm({ name: "s", lat: 0, lon: 0, radiusKm: 0.01 })).toBe(AREA.pointRadiusKm);
    expect(areaRadiusKm({ name: "b", lat: 0, lon: 0, radiusKm: 2 })).toBe(2);
  });

  it("rerank keeps one of a place listed twice", () => {
    const at = (placeId: number, rank: number, name: string, northKm: number): Candidate => ({
      ...cand(placeId, rank),
      place: { ...facts, name, lat: facts.lat + northKm / 111.32 },
    });
    const lists = [
      [
        at(1, 1, "Blank Street Coffee", 0),
        at(2, 2, "Blank Street Coffee", 0.025), // 25 m away: the same shop twice
        at(3, 3, "Blank Street Coffee", 0.4), // another branch
        at(4, 4, "Corner Cafe", 0), // a different place at the same spot
        at(5, 5, "blank street coffee!", DUPLICATE_KM / 2), // names compare normalized
      ],
    ];
    expect(rerank(lists, pq, null, WEIGHTS).map((r) => r.placeId)).toEqual([1, 3, 4]);
  });
});
