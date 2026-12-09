import type { Pool } from "pg";

import { liveVersion } from "@/lib/db";
import { attributionFor } from "@/lib/search/attribution";
import { IndexNotReady } from "@/lib/search/errors";
import type { Attribution } from "@/lib/search/types";

import { ApiError } from "./errors";

export const MAX_KEY_CHARS = 200;
export const MAX_EVIDENCE = 20;
const PREFIX = "/api/v1/places/";
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/;

export type PlaceView = {
  key: string;
  name: string;
  categories: string[];
  address: string | null;
  city: string | null;
  region: string | null;
  country: string | null;
  lat: number;
  lon: number;
  attributes: Record<string, string | boolean>;
  rating: number | null;
  ratingCount: number | null;
  website: string | null;
  phone: string | null;
  dataAsOf: string; // the newest record date among the place's sources
  sources: { id: string; name: string; license: string; attribution: string; url: string }[];
  evidence: { chunkId: number; kind: string; text: string; attribution: Attribution | null }[];
  indexVersion: number;
};

/** A key as places have them: 1 to MAX_KEY_CHARS characters, none of them control characters. */
export function isPlaceKey(key: string): boolean {
  return key.length > 0 && [...key].length <= MAX_KEY_CHARS && !CONTROL.test(key);
}

/** The API path for a place key: each part encoded, ":" and "/" kept readable. */
export function placePath(key: string): string {
  return PREFIX + key.split("/").map((part) => encodeURIComponent(part).replace(/%3A/gi, ":")).join("/");
}

/**
 * The key in a request path below /api/v1/places/, decoded here rather than by the
 * framework so "#", spaces and "/" in keys survive exactly.
 */
export function keyFromPath(pathname: string): string {
  let key: string;
  try {
    key = decodeURIComponent(pathname.slice(PREFIX.length));
  } catch {
    throw new ApiError(400, "bad_request", "The place key is not valid URL encoding.");
  }
  if (!isPlaceKey(key)) {
    throw new ApiError(422, "validation_failed", `key: a place key has 1 to ${MAX_KEY_CHARS} printable characters`);
  }
  return key;
}

/**
 * A place of the live version by its key. A key that was merged into another place (one
 * of its sources' records) gives the path of that place instead; an unknown key, null.
 */
export async function place(db: Pool, key: string): Promise<PlaceView | { redirectTo: string } | null> {
  const live = await liveVersion(db);
  if (!live) throw new IndexNotReady("no live index version yet");
  const { rows } = await db.query(
    `select id, key, name, categories, address, city, region, country, lat, lon, attributes,
            rating, rating_count, website, phone, data_as_of::text as data_as_of
     from place where index_version = $1 and key = $2`,
    [live.id, key],
  );
  if (rows.length === 0) {
    const colon = key.indexOf(":");
    if (colon <= 0) return null;
    const member = await db.query(
      `select p.key from place_source ps join place p on p.id = ps.place_id
       where ps.index_version = $1 and ps.source_id = $2 and ps.source_place_id = $3
       order by p.key limit 1`,
      [live.id, key.slice(0, colon), key.slice(colon + 1)],
    );
    return member.rows.length ? { redirectTo: placePath(member.rows[0].key) } : null;
  }
  const row = rows[0];
  const [sources, chunks] = await Promise.all([
    db.query(
      `select id, name, license, attribution, url from source
       where id in (select source_id from place_source where place_id = $1) order by id`,
      [row.id],
    ),
    // Prose first (descriptions, then reviews), then the generated profile.
    db.query(
      `select id, kind, text, source_id, source_ref from chunk where place_id = $1
       order by case kind when 'description' then 0 when 'review' then 1 else 2 end, position, id
       limit $2`,
      [row.id, MAX_EVIDENCE],
    ),
  ]);
  return {
    key: row.key,
    name: row.name,
    categories: row.categories,
    address: row.address,
    city: row.city,
    region: row.region,
    country: row.country,
    lat: row.lat,
    lon: row.lon,
    attributes: row.attributes ?? {},
    rating: row.rating === null ? null : Number(row.rating),
    ratingCount: row.rating_count,
    website: row.website,
    phone: row.phone,
    dataAsOf: row.data_as_of,
    sources: sources.rows,
    evidence: chunks.rows.map((c) => ({
      chunkId: Number(c.id),
      kind: c.kind,
      text: c.text,
      attribution: attributionFor(c.source_id, c.source_ref),
    })),
    indexVersion: live.id,
  };
}
