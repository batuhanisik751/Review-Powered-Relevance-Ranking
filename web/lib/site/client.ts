// The browser's calls to the API: a search with the visitor's location (a POST, so the
// location is never in a URL; decision 6.3), votes (decision 6.1), and visitor ratings and
// their summaries (decision F.25).

import type { ErrorCode } from "@/lib/api/errors";
import type { RatingSummary } from "@/lib/api/ratings";
import type { SiteSearch } from "@/lib/api/vote";

import { PAGE_SIZE } from "./limits";

export type ClientResult<T> = { ok: true; data: T } | { ok: false; code: ErrorCode | "network"; message: string };

const NETWORK = "Couldn't reach bostonbites. Check your connection and try again.";
const UNKNOWN = "Something went wrong. Try again.";

async function post<T>(url: string, body: unknown, read: (res: Response) => Promise<T>): Promise<ClientResult<T>> {
  let res: Response;
  try {
    res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  } catch {
    return { ok: false, code: "network", message: NETWORK };
  }
  if (res.ok) {
    try {
      return { ok: true, data: await read(res) };
    } catch {
      // a 200 that isn't the API's JSON (a captive portal's page, a body cut short)
      return { ok: false, code: "internal", message: UNKNOWN };
    }
  }
  try {
    const { error } = (await res.json()) as { error?: { code?: ErrorCode; message?: string } };
    if (error?.code && error.message) return { ok: false, code: error.code, message: error.message };
  } catch {
    // not the API's JSON (a proxy's page, say)
  }
  return { ok: false, code: "internal", message: UNKNOWN };
}

export function searchWithLocation(req: {
  q: string;
  city?: string;
  lat: number;
  lon: number;
  radiusKm?: number;
  offset?: number;
}): Promise<ClientResult<SiteSearch>> {
  const body: Record<string, unknown> = { q: req.q };
  if (req.city) body.city = req.city;
  body.lat = req.lat;
  body.lon = req.lon;
  if (req.radiusKm !== undefined) body.radius_km = req.radiusKm;
  body.limit = PAGE_SIZE;
  if (req.offset !== undefined) body.offset = req.offset;
  return post("/api/v1/search", body, (res) => res.json() as Promise<SiteSearch>);
}

export function sendVote(v: { q: string; place: string; vote: "up" | "down"; token: string }): Promise<ClientResult<null>> {
  return post("/api/v1/feedback", v, async () => null);
}

/** Rate a place 1 to 5 stars: only the place and the stars are sent (decision F.25). */
export function sendRating(r: {
  place: string;
  stars: number;
}): Promise<ClientResult<{ place: string; visitorRating: RatingSummary }>> {
  return post("/api/v1/ratings", { place: r.place, stars: r.stars }, (res) => res.json());
}

/** The most places one GET /ratings takes. */
const RATINGS_PER_ASK = 20;

/**
 * Each key's rating summary, asked 20 places a time; null when any answer fails, so the list
 * shows no rating lines rather than some missing.
 */
export async function fetchRatings(keys: string[]): Promise<Record<string, RatingSummary> | null> {
  const unique = [...new Set(keys)];
  const out: Record<string, RatingSummary> = {};
  for (let i = 0; i < unique.length; i += RATINGS_PER_ASK) {
    const params = new URLSearchParams(unique.slice(i, i + RATINGS_PER_ASK).map((k) => ["place", k]));
    try {
      const res = await fetch(`/api/v1/ratings?${params}`);
      if (!res.ok) return null;
      Object.assign(out, ((await res.json()) as { ratings: Record<string, RatingSummary> }).ratings);
    } catch {
      return null;
    }
  }
  return out;
}
