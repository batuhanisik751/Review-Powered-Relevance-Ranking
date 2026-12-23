import type { Pool } from "pg";

import { liveVersion } from "@/lib/db";
import { type Week, weekFrom } from "@/lib/hours";
import { encodeKeyPath, isPlaceKey, MAX_KEY_CHARS } from "@/lib/keys";
import { attributionFor } from "@/lib/search/attribution";
import { IndexNotReady } from "@/lib/search/errors";
import type { Attribution } from "@/lib/search/types";

import { ApiError } from "./errors";

export { isPlaceKey, MAX_KEY_CHARS };
export const MAX_EVIDENCE = 20;
const PREFIX = "/api/v1/places/";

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
  hours: Week | null; // when it is open, or null when that isn't known (decision F.35)
  openingHours: string | null; // the hours as OpenStreetMap has them, understood or not
  dataAsOf: string; // the newest record date among the place's sources
  osm: string | null; // its OpenStreetMap record ("node/123"), if it has one (decision F.29)
  sources: { id: string; name: string; license: string; attribution: string; url: string }[];
  evidence: { chunkId: number; kind: string; text: string; attribution: Attribution | null }[];
  indexVersion: number;
};

/** The API path for a place key. */
export function placePath(key: string): string {
  return PREFIX + encodeKeyPath(key);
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
 * The live place a key names: the key itself, in the form sent or composed (NFC, as every
 * key is stored, so "é" sent as e + an accent still matches), or else the place a merged
 * key's record went into (`merged`). Null when there is none.
 */
export async function resolvePlace(
  db: Pool,
  version: number,
  key: string,
): Promise<{ id: number; key: string; merged: boolean } | null> {
  const forms = [...new Set([key, key.normalize("NFC")])];
  const { rows } = await db.query(
    "select id, key from place where index_version = $1 and key = any($2) order by key = $3 desc limit 1",
    [version, forms, key],
  );
  if (rows.length) return { id: Number(rows[0].id), key: rows[0].key, merged: false };
  const colon = key.indexOf(":");
  if (colon <= 0) return null;
  const member = await db.query(
    `select p.id, p.key from place_source ps join place p on p.id = ps.place_id
     where ps.index_version = $1 and ps.source_id = $2 and ps.source_place_id = any($3)
     order by p.key limit 1`,
    [version, key.slice(0, colon), forms.map((k) => k.slice(colon + 1))],
  );
  const m = member.rows[0];
  return m ? { id: Number(m.id), key: m.key, merged: true } : null;
}

/**
 * A place of the live version by its key. A key that was merged into another place (one
 * of its sources' records) gives the path of that place instead; an unknown key, null.
 */
export async function place(db: Pool, key: string): Promise<PlaceView | { redirectTo: string } | null> {
  const live = await liveVersion(db);
  if (!live) throw new IndexNotReady("no live index version yet");
  const found = await resolvePlace(db, live.id, key);
  if (!found) return null;
  if (found.merged) return { redirectTo: placePath(found.key) };
  const { rows } = await db.query(
    `select id, key, name, categories, address, city, region, country, lat, lon, attributes,
            rating, rating_count, website, phone, opening_hours, open_minutes::text as open_minutes,
            data_as_of::text as data_as_of
     from place where id = $1`,
    [found.id],
  );
  const row = rows[0];
  const [sources, osm, chunks] = await Promise.all([
    db.query(
      `select id, name, license, attribution, url from source
       where id in (select source_id from place_source where place_id = $1) order by id`,
      [row.id],
    ),
    db.query(
      `select source_place_id from place_source where place_id = $1 and source_id = 'osm'
       order by source_place_id limit 1`,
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
    hours: weekFrom(row.open_minutes),
    openingHours: row.opening_hours,
    dataAsOf: row.data_as_of,
    osm: osm.rows[0]?.source_place_id ?? null,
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
