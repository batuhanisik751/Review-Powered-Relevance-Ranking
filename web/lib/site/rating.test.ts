import { describe, expect, it } from "vitest";

import { MIN_SHOWN, ratingView } from "./rating";

// What a rating summary shows (decision F.25): nothing misleading, so never "0.0", and an
// average only once a few visitors have rated the place.

describe("ratingView", () => {
  it("no ratings is none, never an average of 0", () => {
    expect(ratingView({ count: 0, average: null })).toEqual({ kind: "none" });
  });

  it("1 and 2 ratings show how many so far, not their average", () => {
    expect(MIN_SHOWN).toBe(3);
    expect(ratingView({ count: 1, average: 5 })).toEqual({ kind: "few", count: 1 });
    expect(ratingView({ count: 2, average: 1.5 })).toEqual({ kind: "few", count: 2 });
  });

  it("from 3 ratings, shows the average to one decimal and the count", () => {
    expect(ratingView({ count: 3, average: 4 })).toEqual({ kind: "shown", average: "4.0", stars: 4, count: 3 });
    expect(ratingView({ count: 12, average: 4.25 })).toMatchObject({ average: "4.3", count: 12 });
    expect(ratingView({ count: 7, average: 13 / 3 })).toMatchObject({ average: "4.3" });
  });

  it("fills the stars to the nearest half", () => {
    expect(ratingView({ count: 3, average: 4.24 })).toMatchObject({ stars: 4 });
    expect(ratingView({ count: 3, average: 4.25 })).toMatchObject({ stars: 4.5 });
    expect(ratingView({ count: 3, average: 4.75 })).toMatchObject({ stars: 5 });
    expect(ratingView({ count: 3, average: 1 })).toMatchObject({ stars: 1 });
  });
});
