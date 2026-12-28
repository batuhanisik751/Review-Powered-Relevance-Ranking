import { areaRadiusKm } from "./config";
import { haversineKm } from "./geo";
import { normalize } from "./normalize";
import type { Candidate, DecayShape, LatLon, ParsedQuery, Result, Scoring, ScoreParts, Weights } from "./types";

// Second stage: fuse the candidate lists, then score each place on relevance, distance,
// rating and attributes with the weights in config/weights.json.

export const RRF_K = 60; // the default; requests use weights.rrfK
/** Two results with the same name this close are one place listed twice by one source
 * (decision 2.17); the merge joins only different sources, within the same 50 m. */
export const DUPLICATE_KM = 0.05;

/**
 * Reciprocal rank fusion: Σ 1/(k + rank) over the lists a place is in, divided by
 * lists.length / (k + 1), so first in every list scores 1 and the score stays in 0..1.
 */
export function rrf(lists: Candidate[][], k = RRF_K): Map<number, number> {
  const scores = new Map<number, number>();
  if (lists.length === 0) return scores;
  const best = lists.length / (k + 1);
  for (const list of lists) {
    for (const c of list) scores.set(c.placeId, (scores.get(c.placeId) ?? 0) + 1 / (k + c.rank));
  }
  for (const [id, s] of scores) scores.set(id, s / best);
  return scores;
}

/** Two lists of one kind as one: every place once, by score, ranked anew. Both lists' scores must be
 *  on one scale, as two searches of the same kind for the same words are. */
export function mergeLists(a: Candidate[], b: Candidate[]): Candidate[] {
  const byPlace = new Map([...b, ...a].map((c) => [c.placeId, c]));
  return [...byPlace.values()]
    .sort((x, y) => y.score - x.score || x.placeId - y.placeId)
    .map((c, i) => ({ ...c, rank: i + 1 }));
}

/** Both lists (null for one that wasn't searched) with only the places that truly match: those with
 *  every word searched for, and those at least `share` as alike in meaning as the most alike one
 *  (decision F.39). With keywords alone and no place with every word, all stay. Ranks don't change. */
export function onlyMatches(
  lexical: Candidate[] | null,
  dense: Candidate[] | null,
  share: number,
): [Candidate[] | null, Candidate[] | null] {
  const best = Math.max(0, ...(dense ?? []).map((c) => c.score));
  const good = new Set([
    ...(lexical ?? []).filter((c) => c.allWords).map((c) => c.placeId),
    ...(dense ?? []).filter((c) => c.score >= share * best).map((c) => c.placeId),
  ]);
  if (!dense && good.size === 0) return [lexical, dense];
  const keep = (list: Candidate[] | null) => list && list.filter((c) => good.has(c.placeId));
  return [keep(lexical), keep(dense)];
}

/**
 * 1 within the free radius, then falling with x = decayPerKm * (km beyond it): e^-x (exp,
 * the default), max(0, 1 - x) (linear) or e^-(x^2) (gauss).
 */
export function decay(
  km: number,
  w: Pick<Weights, "freeRadiusKm" | "decayPerKm"> & { decayShape?: DecayShape },
): number {
  if (km <= w.freeRadiusKm) return 1;
  const x = w.decayPerKm * (km - w.freeRadiusKm);
  if (w.decayShape === "linear") return Math.max(0, 1 - x);
  if (w.decayShape === "gauss") return Math.exp(-(x * x));
  return Math.exp(-x);
}

/** The share of the requested attributes the place has (true, or "yes" for wheelchair). */
export function attributeShare(
  attributes: Record<string, string | boolean>,
  requested: Set<string>,
): number {
  if (requested.size === 0) return 0;
  let matched = 0;
  for (const key of requested) {
    if (attributes[key] === true || attributes[key] === "yes") matched += 1;
  }
  return matched / requested.size;
}

/**
 * Where distance is measured from, how it falls and how much it weighs: from the named area when
 * the query has one (free within its radius, then w.area's steeper fall and larger weight), else
 * from the user with the weights' own. Shared by rerank and scoringFor so they can't drift.
 */
function distanceRule(pq: ParsedQuery, user: LatLon | null, w: Weights) {
  const origin: LatLon | null = pq.area ?? user;
  const fall = pq.area
    ? { freeRadiusKm: areaRadiusKm(pq.area, w.area.pointRadiusKm), decayPerKm: w.area.decayPerKm }
    : w;
  return { origin, fall, weight: pq.area ? w.area.dist : w.dist };
}

/**
 * The best score a place could get in this search (decision F.24): the weight of each part that
 * can be earned in it. Distance can be earned only with a place to measure from, features only
 * when the query asks for some, and a rating only while its weight is above 0; a weight below 0
 * can only lower a score. Every place rerank scores is at or below it.
 */
export function scoringFor(pq: ParsedQuery, user: LatLon | null, w: Weights): Scoring {
  const { origin, weight } = distanceRule(pq, user, w);
  const distance = origin !== null;
  const features = pq.attributes.size > 0;
  const counted = [w.rel, distance ? weight : 0, features ? w.attr : 0, w.rating];
  return { max: counted.reduce((sum, x) => sum + Math.max(0, x), 0), distance, features };
}

export type RankedPlace = Omit<Result, "evidence"> & {
  chunkIds: number[]; // best chunk from each list, best-ranked first
};

/**
 * Rerank the candidates. Distance is from the named area when the query has one (free
 * within its radius, then w.area's steeper exponential fall and larger weight, so places in
 * the area come first), else from the user with the weights' radius, fall, shape and weight.
 */
export function rerank(
  lists: Candidate[][],
  pq: ParsedQuery,
  user: LatLon | null,
  w: Weights,
): RankedPlace[] {
  const { origin, fall, weight: distWeight } = distanceRule(pq, user, w);
  const relevance = rrf(lists, w.rrfK);
  const seen = new Map<number, { facts: Candidate["place"]; picks: [number, number][] }>();
  for (const list of lists) {
    for (const c of list) {
      const entry = seen.get(c.placeId) ?? { facts: c.place, picks: [] };
      entry.picks.push([c.rank, c.bestChunkId]);
      seen.set(c.placeId, entry);
    }
  }
  const ranked: (RankedPlace & { facts: Candidate["place"] })[] = [];
  for (const [placeId, { facts, picks }] of seen) {
    const distanceKm = origin ? haversineKm(origin, facts) : null;
    const scoreParts: ScoreParts = {
      relevance: relevance.get(placeId) ?? 0,
      distance: distanceKm === null ? 0 : decay(distanceKm, fall),
      rating: facts.rating === null ? 0 : Math.min(1, Math.max(0, facts.rating / 5)),
      attributes: attributeShare(facts.attributes, pq.attributes),
    };
    const score =
      w.rel * scoreParts.relevance +
      distWeight * scoreParts.distance +
      w.rating * scoreParts.rating +
      w.attr * scoreParts.attributes;
    picks.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const chunkIds = [...new Set(picks.map(([, id]) => id))];
    ranked.push({ placeId, score, scoreParts, distanceKm, chunkIds, facts });
  }
  ranked.sort((a, b) => b.score - a.score || a.placeId - b.placeId);
  return withoutDuplicates(ranked).map(({ placeId, score, scoreParts, distanceKm, chunkIds }) => ({
    placeId,
    score,
    scoreParts,
    distanceKm,
    chunkIds,
  }));
}

/** Drop a result when a better one has the same normalized name within DUPLICATE_KM. */
function withoutDuplicates<T extends { facts: Candidate["place"] }>(ranked: T[]): T[] {
  const kept: { name: string; at: Candidate["place"] }[] = [];
  return ranked.filter(({ facts }) => {
    const name = normalize(facts.name);
    if (kept.some((k) => k.name === name && haversineKm(k.at, facts) <= DUPLICATE_KM)) {
      return false;
    }
    kept.push({ name, at: facts });
    return true;
  });
}
