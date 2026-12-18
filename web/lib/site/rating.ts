import type { RatingSummary } from "@/lib/api/ratings";

// What a place's rating summary shows (decision F.25). Nothing misleading: no ratings is never
// shown as 0, and the average shows only once MIN_SHOWN visitors have rated the place, so one or
// two ratings can't stand for everyone; fewer show how many so far.

export const MIN_SHOWN = 3;

export type RatingView =
  | { kind: "none" }
  | { kind: "few"; count: number }
  | { kind: "shown"; average: string; stars: number; count: number };

export function ratingView(s: RatingSummary): RatingView {
  if (s.count === 0 || s.average === null) return { kind: "none" };
  if (s.count < MIN_SHOWN) return { kind: "few", count: s.count };
  return {
    kind: "shown",
    average: (Math.round(s.average * 10) / 10).toFixed(1),
    stars: Math.round(s.average * 2) / 2,
    count: s.count,
  };
}
