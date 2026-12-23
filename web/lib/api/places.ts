import type { Pool } from "pg";
import { z } from "zod";

import { liveVersion } from "@/lib/db";
import { type Week, weekFrom } from "@/lib/hours";
import { isPlaceKey, MAX_KEY_CHARS, MAX_KEYS_ASKED } from "@/lib/keys";
import { IndexNotReady } from "@/lib/search/errors";

import { type RatingSummary, withVisitorRatings } from "./ratings";

// Several places at once, for a shared list (decision F.27).

export type ListedPlace = {
  key: string;
  name: string;
  categories: string[];
  address: string | null;
  hours: Week | null; // decision F.35
  visitorRating: RatingSummary | null;
};
export type PlacesAnswer = { places: ListedPlace[]; missing: string[] };

const keysBody = z.object(
  {
    keys: z
      .array(
        z
          .string({ error: "keys must be place keys" })
          .refine(isPlaceKey, `each key must be 1 to ${MAX_KEY_CHARS} characters`),
        { error: "keys must be a list of place keys" },
      )
      .min(1, `give 1 to ${MAX_KEYS_ASKED} keys`)
      .max(MAX_KEYS_ASKED, `give 1 to ${MAX_KEYS_ASKED} keys`),
  },
  { error: "the body must be a JSON object" },
);

/** The keys in a POST body, repeats dropped. */
export function keysFromBody(body: unknown): string[] {
  return [...new Set(keysBody.parse(body).keys)];
}

/**
 * The live places the keys name, in the order asked, each once, and the keys that name none. A key
 * is matched as resolvePlace (place.ts) matches it: as sent or composed (NFC), or else as a record
 * that was merged into a place.
 */
export async function placesByKeys(db: Pool, keys: string[]): Promise<PlacesAnswer> {
  const live = await liveVersion(db);
  if (!live) throw new IndexNotReady("no live index version yet");
  const { rows } = await db.query<Omit<ListedPlace, "hours" | "visitorRating"> & { n: string; open_minutes: string | null }>(
    `with asked as (
       select n, sent, composed from unnest($2::text[], $3::text[]) with ordinality as a (sent, composed, n)
     ), direct as (
       select distinct on (a.n) a.n, p.id
       from asked a join place p on p.index_version = $1 and p.key in (a.sent, a.composed)
       order by a.n, p.key = a.sent desc
     ), merged as (
       select distinct on (a.n) a.n, p.id
       from asked a
       join place_source ps on ps.index_version = $1
         and ps.source_id = split_part(a.sent, ':', 1)
         -- = any(array) rather than in (...): only this form uses the index for both.
         and ps.source_place_id = any(array[
           substr(a.sent, strpos(a.sent, ':') + 1), substr(a.composed, strpos(a.composed, ':') + 1)])
       join place p on p.id = ps.place_id
       where strpos(a.sent, ':') > 1 and not exists (select 1 from direct d where d.n = a.n)
       order by a.n, p.key
     )
     select f.n, p.key, p.name, p.categories, p.address, p.open_minutes::text as open_minutes
     from (select * from direct union all select * from merged) f join place p on p.id = f.id
     order by f.n`,
    [live.id, keys, keys.map((k) => k.normalize("NFC"))],
  );
  const found = new Set(rows.map((r) => Number(r.n)));
  const seen = new Set<string>();
  const results = rows
    .filter((r) => !seen.has(r.key) && seen.add(r.key))
    .map(({ key, name, categories, address, open_minutes }) => ({ key, name, categories, address, hours: weekFrom(open_minutes) }));
  const { results: places } = await withVisitorRatings(db, { indexVersion: live.id, results });
  return { places, missing: keys.filter((_, i) => !found.has(i + 1)) };
}
