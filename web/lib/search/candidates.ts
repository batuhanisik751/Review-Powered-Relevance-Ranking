import type { Pool } from "pg";

import { QUARTER } from "../hours";
import { DEFAULT_CITY, WEIGHTS, areaRadiusKm } from "./config";
import { provedBy } from "./features";
import { boxAround, intersectBoxes, KM_PER_DEG_LAT, radiusBox, widenedBox, type Box } from "./geo";
import { STOPWORDS } from "./stopwords";
import type { Candidate, LatLon, ParsedQuery, Weights } from "./types";

/** A radius search: only places within radiusKm of point are wanted. */
export type Near = { point: LatLon; radiusKm: number };
/** What a place's data must say for it to be found at all: every feature in `has` (decision F.30), and
 *  that it is open for the whole quarter hour that starts at `openAt`, a minute of the week (F.36). */
export type Filters = { has?: string[]; openAt?: number };

// First-stage retrieval: full-text and vector candidates, each with the place's best
// chunk. Both take the index version from the caller (one liveVersion() per search), so
// the two lists never mix versions if a build switches versions mid-request.

export const DEFAULT_K = 100;
export const DENSE_OVERFETCH = 3; // chunks fetched per wanted place, before keeping one each
export const HNSW_EF_SEARCH = 400;
// The vector query's own time limit, in ms, above the site role's 3 s for every other query.
// A Neon compute that just woke reads the HNSW index from storage on its first vector query,
// nearly 3 s, and past the limit the search falls back to keywords (decision 9.5, E81).
export const DENSE_STATEMENT_TIMEOUT_MS = 8000;
/** Full-text search ORs the words, so its cost grows with each one: a 300-character query
 * of distinct food words (about 65) took 80 times as long as "vegan burger". */
export const MAX_KEYWORDS = 16;

type Row = {
  place_id: string;
  chunk_id: string;
  score: number;
  name: string;
  lat: number;
  lon: number;
  attributes: Record<string, string | boolean>;
  rating: string | null; // numeric comes back as text
  all_words?: boolean;
};

/** The named area's box (its radius plus a margin), else the box of the query's city,
 * or of the default city, widened by the free radius. With a radius, only the part of it
 * within the radius's box: candidates are then the best inside the radius, not the best
 * city-wide that happen to be near. */
export function searchBox(
  pq: ParsedQuery,
  w: Pick<Weights, "freeRadiusKm" | "area"> = WEIGHTS,
  near?: Near,
): Box {
  const box = pq.area
    ? boxAround(pq.area, areaRadiusKm(pq.area, w.area.pointRadiusKm) + w.area.marginKm)
    : widenedBox(pq.city ?? DEFAULT_CITY, w.freeRadiusKm);
  return near ? intersectBoxes(box, radiusBox(near.point, near.radiusKm)) : box;
}

/** "Near" a visitor is at least the nearest this many places, of any kind. */
const NEAREST = 200;

/** How far to look for places near a point (decision F.39): radiusKm, or as far as it takes to have
 *  the NEAREST places inside, up to four times that. A wider circle than needed would let better
 *  matches at its far side crowd the near ones out again. Like the candidate queries, this one
 *  doesn't carry the exact location: it measures from the nearest 0.01 degree. */
export async function reachKm(db: Pool, version: number, point: LatLon, radiusKm: number): Promise<number> {
  const [lat, lon] = [Math.round(point.lat * 100) / 100, Math.round(point.lon * 100) / 100];
  const { rows } = await db.query<{ km: number }>(
    `select sqrt(((lat - $2) * $4) ^ 2 + ((lon - $3) * $5) ^ 2) as km from place
     where index_version = $1 order by km limit 1 offset ${NEAREST - 1}`,
    [version, lat, lon, KM_PER_DEG_LAT, KM_PER_DEG_LAT * Math.cos((lat * Math.PI) / 180)],
  );
  return Math.min(Math.max(radiusKm, rows[0]?.km ?? Infinity), 4 * radiusKm);
}

function toCandidates(rows: Row[], source: Candidate["source"]): Candidate[] {
  return rows.map((row, i) => ({
    placeId: Number(row.place_id),
    source,
    rank: i + 1,
    score: Number(row.score),
    bestChunkId: Number(row.chunk_id),
    ...(row.all_words === undefined ? {} : { allWords: row.all_words }),
    place: {
      name: row.name,
      lat: row.lat,
      lon: row.lon,
      attributes: row.attributes ?? {},
      rating: row.rating === null ? null : Number(row.rating),
    },
  }));
}

/**
 * The part of a query's WHERE that keeps the places the filters allow, and its parameters, numbered
 * from `first`. It belongs in the candidate queries, not after them: a place with the feature must
 * not be lost for ranking below a hundred without it. jsonb containment is something Postgres can
 * estimate, so it reads the few places kept instead of walking the vector index past all the others.
 */
function keeping({ has = [], openAt }: Filters, first: number): { where: string; params: (string[] | string)[] } {
  // A place has a feature when its value is true, or "yes" as OSM's wheelchair tag says it.
  const params: (string[] | string)[] = has.map((feature) =>
    provedBy(feature).flatMap((key) => [JSON.stringify({ [key]: true }), JSON.stringify({ [key]: "yes" })]),
  );
  const where = params.map((_, i) => `and p.attributes @> any($${first + i}::text[]::jsonb[])`);
  if (openAt !== undefined) {
    where.push(`and p.open_minutes @> $${first + params.length}::int4range`);
    params.push(`[${openAt},${openAt + QUARTER})`);
  }
  return { where: where.join(" "), params };
}

/** The first MAX_KEYWORDS distinct non-stopword words of the text, for full-text search. */
export function keywordText(text: string): string {
  const words = new Set(text.split(" ").filter((w) => w && !STOPWORDS.has(w)));
  return [...words].slice(0, MAX_KEYWORDS).join(" ");
}

/**
 * Postgres full-text search. Query words are ORed (plainto_tsquery's ANDs become ORs),
 * so a long query still finds places that match some of it; ts_rank_cd ranks places that
 * match more words, closer together, higher. A stopword-only query matches nothing.
 */
export async function lexicalCandidates(
  db: Pool,
  pq: ParsedQuery,
  version: number,
  k = DEFAULT_K,
  w: Pick<Weights, "freeRadiusKm" | "area"> = WEIGHTS,
  near?: Near,
  filters: Filters = {},
): Promise<Candidate[]> {
  const keywords = keywordText(pq.matchText);
  if (!keywords) return [];
  const [minLon, minLat, maxLon, maxLat] = searchBox(pq, w, near);
  const filter = keeping(filters, 8);
  const { rows } = await db.query<Row>(
    `with q as (
       select words, replace(words::text, ' & ', ' | ')::tsquery as query
       from plainto_tsquery('english', $1) as words
     ), best as (
       select distinct on (c.place_id) c.place_id, c.id as chunk_id,
              ts_rank_cd(c.tsv, q.query) as score, p.name, p.lat, p.lon, p.attributes,
              p.rating, c.tsv @@ q.words as all_words
       from q, chunk c
       join place p on p.id = c.place_id
       where c.index_version = $2 and c.tsv @@ q.query
         and p.lon between $3 and $5 and p.lat between $4 and $6 ${filter.where}
       order by c.place_id, score desc, c.id
     )
     select * from best order by score desc, place_id limit $7`,
    [keywords, version, minLon, minLat, maxLon, maxLat, k, ...filter.params],
  );
  return toCandidates(rows, "lexical");
}

// A place's dense score, from the nearest chunks fetched: its best chunk's similarity...
const BEST = `best as (
         select distinct on (place_id) place_id, id as chunk_id, distance,
                name, lat, lon, attributes, rating
         from nearest
         order by place_id, distance, id
       )`;
// ...or the mean of its best three (fewer if fewer were fetched); the best one is still the
// evidence shown. A mean of distances is 1 minus the mean of similarities.
const MEAN3 = `ranked as (
         select *, row_number() over (partition by place_id order by distance, id) as n
         from nearest
       ), best as (
         select place_id, min(id) filter (where n = 1) as chunk_id,
                avg(distance) filter (where n <= 3) as distance,
                min(name) as name, min(lat) as lat, min(lon) as lon,
                (array_agg(attributes))[1] as attributes, min(rating) as rating
         from ranked
         group by place_id
       )`;

/**
 * pgvector cosine search over chunks: fetches DENSE_OVERFETCH * k nearest chunks in the
 * box, keeps each place once, and scores it 1 - cosine distance of its nearest chunk (or the
 * mean of its nearest three, with chunkAggregation "mean3").
 */
export async function denseCandidates(
  db: Pool,
  vec: Float32Array,
  pq: ParsedQuery,
  version: number,
  k = DEFAULT_K,
  w: Pick<Weights, "freeRadiusKm" | "area" | "chunkAggregation"> = WEIGHTS,
  near?: Near,
  filters: Filters = {},
): Promise<Candidate[]> {
  const [minLon, minLat, maxLon, maxLat] = searchBox(pq, w, near);
  const filter = keeping(filters, 9);
  const vector = `[${Array.from(vec).join(",")}]`;
  const client = await db.connect();
  try {
    await client.query("begin");
    // SET LOCAL lasts until commit, so these never leak to the pool's other requests.
    // The iterative scan keeps the HNSW index returning rows when the box filters many out.
    await client.query(`set local statement_timeout = ${DENSE_STATEMENT_TIMEOUT_MS}`);
    await client.query(`set local hnsw.ef_search = ${HNSW_EF_SEARCH}`);
    await client.query("set local hnsw.iterative_scan = relaxed_order");
    const { rows } = await client.query<Row>(
      `with nearest as materialized (
         select c.id, c.place_id, c.embedding <=> $1::vector as distance,
                p.name, p.lat, p.lon, p.attributes, p.rating
         from chunk c
         join place p on p.id = c.place_id
         where c.index_version = $2
           and p.lon between $3 and $5 and p.lat between $4 and $6 ${filter.where}
         order by c.embedding <=> $1::vector
         limit $7
       ), ${w.chunkAggregation === "mean3" ? MEAN3 : BEST}
       select place_id, chunk_id, 1 - distance as score, name, lat, lon, attributes, rating
       from best order by distance, place_id limit $8`,
      [vector, version, minLon, minLat, maxLon, maxLat, k * DENSE_OVERFETCH, k, ...filter.params],
    );
    await client.query("commit");
    return toCandidates(rows, "dense");
  } catch (err) {
    await client.query("rollback").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}
