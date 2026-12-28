// "More like this" on a place's page (decision F.40): places of its kind whose profiles are the most
// alike by the index's own vectors, those nearby first. Nothing is embedded here, so it claims no
// search. The page reads it through cached.ts; tests pass their own database.

import type { Pool } from "pg";

import { errorLogLine, getPool, liveVersion } from "@/lib/db";
import { type Week, weekFrom } from "@/lib/hours";
import { haversineKm, radiusBox } from "@/lib/search/geo";
import { normalize } from "@/lib/search/normalize";

import type { Deps } from "./data";
import { kindOf } from "./kind";
import { type PlaceCard, placeCard } from "./saved";

export const SIMILAR_PLACES = 5;
/** Places this near come first; ones farther away only fill up the list. */
const NEARBY_KM = 2;
/** The most alike read of each list: plenty to find SIMILAR_PLACES of one kind among. */
const READ = 200;

export type SimilarPlace = { place: PlaceCard; km: number; hours: Week | null };
type Row = PlaceCard & { lat: number; lon: number; open_minutes: string | null };

/** One name is the other, or the other with more words after it: "Mike's Pastry - Assembly Row". */
function sameChain(a: string, b: string): boolean {
  const [x, y] = [normalize(a), normalize(b)];
  return x === y || x.startsWith(`${y} `) || y.startsWith(`${x} `);
}

/** Up to SIMILAR_PLACES places like the one with this key, none of them another branch of it and no
 *  chain twice; null when they can't be read, so that the page does without. */
export async function loadSimilar(key: string, deps: Pick<Deps, "db"> = {}): Promise<SimilarPlace[] | null> {
  try {
    const db = deps.db ?? getPool();
    const live = await liveVersion(db);
    if (!live) return null;
    const { rows } = await db.query<Row & { id: string; vector: string }>(
      `select p.id, p.name, p.categories, p.lat, p.lon, c.embedding::text as vector
       from place p join chunk c on c.place_id = p.id
       where p.index_version = $1 and p.key = $2 and c.kind = 'profile' and c.embedding is not null
       order by c.position, c.id limit 1`,
      [live.id, key],
    );
    if (rows.length === 0) return [];
    const me = rows[0];
    const [near, anywhere] = await Promise.all([
      mostAlike(db, live.id, me, radiusBox(me, NEARBY_KM)),
      mostAlike(db, live.id, me, [-180, -90, 180, 90]),
    ]);
    const kind = kindOf(me.categories);
    const nearby = near.filter((p) => haversineKm(me, p) <= NEARBY_KM);
    const found: Row[] = [];
    for (const p of [...nearby, ...anywhere]) {
      if (found.length === SIMILAR_PLACES) break;
      if (kindOf(p.categories) !== kind || [me, ...found].some((q) => sameChain(p.name, q.name))) continue;
      found.push(p);
    }
    return found.map((p) => ({ place: placeCard(p), km: haversineKm(me, p), hours: weekFrom(p.open_minutes) }));
  } catch (err) {
    console.error("site: similar places unreadable:", errorLogLine(err));
    return null;
  }
}

/** The other places in a box, most alike first. Every profile is compared ("+ 0" keeps the
 *  approximate index out, which returns too few once a box filters its rows): a few milliseconds. */
async function mostAlike(
  db: Pool,
  version: number,
  me: { id: string; vector: string },
  [west, south, east, north]: readonly number[],
): Promise<Row[]> {
  const { rows } = await db.query<Row>(
    `select p.key, p.name, p.categories, p.address, p.lat, p.lon, p.open_minutes::text as open_minutes
     from place p join chunk c on c.place_id = p.id
     where p.index_version = $1 and p.id <> $2 and p.lat between $3 and $4 and p.lon between $5 and $6
       and c.kind = 'profile' and c.position = 0 and c.embedding is not null
     order by (c.embedding <=> $7::vector) + 0, p.id limit ${READ}`,
    [version, me.id, south, north, west, east, me.vector],
  );
  return rows;
}
