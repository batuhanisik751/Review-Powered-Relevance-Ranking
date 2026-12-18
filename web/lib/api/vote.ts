import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

import type { ResultView, SearchResponse } from "@/lib/search/types";

import type { RatingSummary } from "./ratings";

// Every search result carries a vote token: an HMAC of the query and the place key. A vote
// must send it back, so votes only ever pair a query with a place that query returned
// (decision C.8). The key is FEEDBACK_SECRET; in development and tests, a random one per
// process. Production without it takes no votes.

const TOKEN_BYTES = 16; // 22 base64url characters

let devSecret: Buffer | null = null;

function secret(): Buffer | null {
  const configured = process.env.FEEDBACK_SECRET?.trim();
  if (configured) return Buffer.from(configured);
  if (process.env.NODE_ENV === "production") return null;
  devSecret ??= randomBytes(32);
  return devSecret;
}

/** Whether votes can be taken: production needs FEEDBACK_SECRET. */
export function votesOn(): boolean {
  return secret() !== null;
}

function sign(key: Buffer, q: string, place: string): Buffer {
  return createHmac("sha256", key).update(`${q}\n${place}`).digest().subarray(0, TOKEN_BYTES);
}

/** The token for a vote on `place` from the search `q` (as the answer's `query` gives it). */
export function voteToken(q: string, place: string): string | null {
  const key = secret();
  return key && sign(key, q, place).toString("base64url");
}

/** Whether `token` is the one the search `q` gave `place`. */
export function isVoteToken(q: string, place: string, token: string): boolean {
  const key = secret();
  if (!key) return false;
  const given = Buffer.from(token, "base64url");
  const expected = sign(key, q, place);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

/** A result as the API and the site send it: with the token a vote on it must carry, and in API
 *  answers its visitors' rating summary (decision F.25; the site's own pages read it apart). */
export type VotedResult = ResultView & { voteToken: string | null; visitorRating?: RatingSummary | null };
export type SiteSearch = Omit<SearchResponse, "results"> & { results: VotedResult[] };

/** Each result with the token a vote on it must send back (POST /feedback). */
export function withVoteTokens(res: SearchResponse): SiteSearch {
  return { ...res, results: res.results.map((r) => ({ ...r, voteToken: voteToken(res.query, r.key) })) };
}
