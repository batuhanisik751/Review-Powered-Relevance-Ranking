import { describe, expect, it } from "vitest";

import { AREA, WEIGHTS, areaRadiusKm } from "./config";
import { haversineKm } from "./geo";
import { DUPLICATE_KM, decay, mergeLists, onlyMatches, rerank, rrf, scoringFor } from "./rank";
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

  it("rrf uses weights.rrfK", () => {
    const relevance = (rrfK: number) =>
      rerank([[cand(1, 1), cand(2, 2)]], pq, null, { ...WEIGHTS, rrfK }).map(
        (r) => r.scoreParts.relevance,
      );
    // 1/(k+1) and 1/(k+2), divided by the best possible 1/(k+1).
    expect(relevance(10)[0]).toBeCloseTo(1, 12);
    expect(relevance(10)[1]).toBeCloseTo(11 / 12, 12);
    expect(relevance(60)[1]).toBeCloseTo(61 / 62, 12);
    expect(WEIGHTS.rrfK).toBe(60);
  });

  it("decay shapes", () => {
    const at = (decayShape: "exp" | "linear" | "gauss", km: number) =>
      decay(km, { freeRadiusKm: 5, decayPerKm: 0.15, decayShape });
    expect(at("exp", 7)).toBeCloseTo(0.7408, 4);
    expect(at("linear", 7)).toBeCloseTo(0.7, 12);
    expect(at("gauss", 7)).toBeCloseTo(0.9139, 4);
    for (const shape of ["exp", "linear", "gauss"] as const) {
      expect(at(shape, 0), shape).toBe(1);
      expect(at(shape, 5), shape).toBe(1);
      expect(at(shape, 20), shape).toBeLessThan(at(shape, 7));
    }
    expect(at("linear", 50)).toBe(0); // never below 0
    expect(WEIGHTS.decayShape).toBe("exp");
  });

  it("the decay shape applies to the user's distance, not a named area's", () => {
    const north = { name: "North End", lat: 42.365, lon: -71.054, radiusKm: 0.3 };
    const far = { ...facts, lat: 42.38, lon: -71.054 }; // about 1.7 km north of the area
    const list = [{ ...cand(1, 1), place: far }];
    const withArea = (decayShape: "exp" | "gauss") =>
      rerank([list], { ...pq, area: north }, null, { ...WEIGHTS, decayShape })[0].scoreParts.distance;
    expect(withArea("gauss")).toBe(withArea("exp"));
  });

  it("area settings come from the weights", () => {
    const north = { name: "North End", lat: 42.365, lon: -71.054, radiusKm: 0.3 };
    const near = { ...cand(1, 1), place: { ...facts, lat: 42.365, lon: -71.054 } };
    const score = (dist: number) =>
      rerank([[near]], { ...pq, area: north }, null, { ...WEIGHTS, area: { ...WEIGHTS.area, dist } })[0]
        .score;
    expect(score(2) - score(0.5)).toBeCloseTo(1.5, 12); // distance part is 1 inside the area
    expect(WEIGHTS.area).toEqual(AREA);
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

// How a search's scores compare (decision F.24): the best score a place could get in this search,
// from the parts that can be earned in it.
describe("scoringFor", () => {
  const user = { lat: 42.36, lon: -71.06 };
  const area = { name: "north end", lat: 42.365, lon: -71.054, radiusKm: 0.4 };

  it("counts only the description when there is nothing to measure from and no features", () => {
    expect(scoringFor(pq, null, WEIGHTS)).toEqual({ max: WEIGHTS.rel, distance: false, features: false });
    expect(WEIGHTS.rel).toBe(1);
  });

  it("counts distance from a named area with the area's weight", () => {
    const s = scoringFor({ ...pq, area }, user, WEIGHTS);
    expect(s).toEqual({ max: WEIGHTS.rel + WEIGHTS.area.dist, distance: true, features: false });
    expect(s.max).toBeCloseTo(1.5, 12);
  });

  it("counts distance from the visitor with the top-level weight", () => {
    const s = scoringFor(pq, user, WEIGHTS);
    expect(s).toEqual({ max: WEIGHTS.rel + WEIGHTS.dist, distance: true, features: false });
    expect(s.max).toBeCloseTo(1.25, 12);
  });

  it("counts features only when the query asks for some", () => {
    const s = scoringFor({ ...pq, attributes: new Set(["wifi"]) }, null, WEIGHTS);
    expect(s).toEqual({ max: WEIGHTS.rel + WEIGHTS.attr, distance: false, features: true });
    expect(s.max).toBeCloseTo(1.15, 12);
  });

  it("counts a rating only while its weight is above 0, and never a weight below 0", () => {
    expect(scoringFor(pq, null, { ...WEIGHTS, rating: 0.2 }).max).toBeCloseTo(WEIGHTS.rel + 0.2, 12);
    expect(scoringFor(pq, user, { ...WEIGHTS, dist: -0.1 }).max).toBeCloseTo(WEIGHTS.rel, 12);
  });

  it("no ranked place scores above it", () => {
    const lexical = [cand(1, 1), cand(2, 2), cand(3, 3)];
    const dense = [cand(1, 1, "dense"), cand(3, 2, "dense")];
    const asks = { ...pq, attributes: new Set(["wifi"]) };
    for (const [query, from] of [
      [pq, null],
      [pq, user],
      [{ ...pq, area }, null],
      [asks, user],
    ] as const) {
      const max = scoringFor(query, from, WEIGHTS).max;
      for (const r of rerank([lexical, dense], query, from, WEIGHTS)) expect(r.score).toBeLessThanOrEqual(max + 1e-12);
    }
  });
});

describe("a preference's lists (decision F.39)", () => {
  const ids = (list: Candidate[]) => list.map((c) => c.placeId);
  const scored = (placeId: number, score: number, extra: Partial<Candidate> = {}) => ({ ...cand(placeId, 1), score, ...extra });

  it("mergeLists keeps every place once, by score then id, and ranks them anew", () => {
    const merged = mergeLists([scored(5, 0.9), scored(2, 0.5)], [scored(5, 0.9), scored(1, 0.7), scored(9, 0.5)]);
    expect(merged.map((c) => [c.placeId, c.rank])).toEqual([[5, 1], [1, 2], [2, 3], [9, 4]]);
    expect(mergeLists([], [])).toEqual([]);
  });

  it("onlyMatches keeps places alike enough to the best, or with every word, in both lists", () => {
    const lexical = [scored(1, 0.3, { allWords: true }), scored(2, 0.2), scored(3, 0.1)];
    const dense = [scored(4, 0.8), scored(2, 0.48), scored(3, 0.47), scored(1, 0.1)];
    const [words, meaning] = onlyMatches(lexical, dense, 0.6);
    expect(ids(words!)).toEqual([1, 2]);
    expect(ids(meaning!)).toEqual([4, 2, 1]);
  });

  it("onlyMatches copes with one list, none, and scores at or below zero", () => {
    expect(onlyMatches(null, [scored(1, 0.5), scored(2, 0.1)], 0.6).map((l) => l && ids(l))).toEqual([null, [1]]);
    const words = [scored(1, 0.3, { allWords: true }), scored(2, 0.4)];
    expect(onlyMatches(words, null, 0.6).map((l) => l && ids(l))).toEqual([[1], null]);
    // None has every word, and nothing else tells them apart.
    expect(onlyMatches([scored(1, 0.3), scored(2, 0.4)], null, 0.6).map((l) => l && ids(l))).toEqual([[1, 2], null]);
    expect(onlyMatches([], [scored(1, 0), scored(2, -0.1)], 0.6).map((l) => l && ids(l))).toEqual([[], [1]]);
    expect(onlyMatches([], [], 0.6)).toEqual([[], []]);
  });
});
