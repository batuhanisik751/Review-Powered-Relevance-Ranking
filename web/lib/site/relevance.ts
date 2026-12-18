import type { Scoring, ScoreParts } from "@/lib/search/types";

// What a result card shows for relevance (decision F.24). The overall number is the result's
// score as a share of the best score possible in its search (Scoring.max), so it keeps the list's
// order and reads the same on every page of one search; it compares places within that search
// and isn't a probability that a place is good. The parts are each out of 100, and a part that
// can't be earned in the search (distance with nothing to measure from, features nobody asked
// for) is null, never 0.

export type RelevanceView = {
  overall: number;
  description: number;
  distance: number | null;
  features: number | null;
};

/** A share between 0 and 1 as a whole number out of 100. */
function outOf100(share: number): number {
  return Math.round(100 * Math.min(1, Math.max(0, share)));
}

export function relevanceOf(r: { score: number; scoreParts: ScoreParts }, s: Scoring): RelevanceView {
  return {
    overall: s.max > 0 ? outOf100(r.score / s.max) : 0,
    description: outOf100(r.scoreParts.relevance),
    distance: s.distance ? outOf100(r.scoreParts.distance) : null,
    features: s.features ? outOf100(r.scoreParts.attributes) : null,
  };
}
