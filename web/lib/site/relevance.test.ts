import { describe, expect, it } from "vitest";

import type { Scoring, ScoreParts } from "@/lib/search/types";

import { relevanceOf } from "./relevance";

// What a result card shows for relevance (decision F.24): the score as a share of the best
// possible in its search, and the parts that can be earned in it, each out of 100.

const ALL: Scoring = { max: 1.4, distance: true, features: true };
const parts = (relevance: number, distance = 0, attributes = 0): ScoreParts => ({
  relevance,
  distance,
  rating: 0,
  attributes,
});

describe("relevanceOf", () => {
  it("is the score as a share of the best possible, rounded", () => {
    const r = relevanceOf({ score: 1.288, scoreParts: parts(0.888, 1, 1) }, ALL);
    expect(r.overall).toBe(92);
    expect(r).toEqual({ overall: 92, description: 89, distance: 100, features: 100 });
  });

  it("leaves out the parts that can't be earned, rather than showing 0", () => {
    const r = relevanceOf({ score: 0.86, scoreParts: parts(0.86) }, { max: 1, distance: false, features: false });
    expect(r.distance).toBeNull();
    expect(r.features).toBeNull();
  });

  it("with only the description, gives the same overall and description numbers", () => {
    const r = relevanceOf({ score: 0.857, scoreParts: parts(0.857) }, { max: 1, distance: false, features: false });
    expect(r.overall).toBe(86);
    expect(r.description).toBe(86);
  });

  it("stays within 0 to 100 when float error or a negative weight would pass it", () => {
    expect(relevanceOf({ score: 1.4000000001, scoreParts: parts(1, 1, 1) }, ALL).overall).toBe(100);
    expect(relevanceOf({ score: -0.05, scoreParts: parts(0) }, ALL).overall).toBe(0);
    expect(relevanceOf({ score: 0.5, scoreParts: parts(0.5) }, { max: 0, distance: false, features: false }).overall).toBe(0);
  });

  it("keeps the list's order", () => {
    // Scores as rerank makes them with the repo's weights and a location, for many part mixes.
    let seed = 7;
    const random = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const scored = Array.from({ length: 50 }, () => {
      const p = parts(random(), random(), [0, 0.5, 1][Math.floor(random() * 3)]);
      return { score: p.relevance + 0.25 * p.distance + 0.15 * p.attributes, scoreParts: p };
    });
    const byScore = [...scored].sort((a, b) => b.score - a.score);
    const shown = byScore.map((r) => relevanceOf(r, ALL).overall);
    for (let i = 1; i < shown.length; i++) expect(shown[i]).toBeLessThanOrEqual(shown[i - 1]);
  });
});
