// What a neighborhood's pages read (decision F.32), from the live version only. The pages read
// it through cached.ts; tests pass their own database.

import type { Pool } from "pg";

import { errorLogLine, getPool, liveVersion } from "@/lib/db";
import { type Week, weekFrom } from "@/lib/hours";
import { attributionFor } from "@/lib/search/attribution";
import { IndexNotReady } from "@/lib/search/errors";
import type { Snippet } from "@/lib/search/types";

import { AREA_LISTS, areaAt, areaBySlug, type Box, searchBox } from "./areas";
import { type Deps, stateFor } from "./data";
import { type KindColor, KINDS, kindOf } from "./kind";
import { type PlaceCard, placeCard } from "./saved";

export const AREA_PAGE_SIZE = 50;
/** How many of the travel guide's places an area's page starts with. */
export const START_HERE = 6;

export type AreaDots = Partial<Record<KindColor, [number, number][]>>; // [lon, lat]
export type ListedPlace = { place: PlaceCard; snippet: Snippet | null; hours: Week | null };
export type StartPlace = { place: PlaceCard; snippet: Snippet; hours: Week | null; lat: number; lon: number };
export type AreaState =
  | { kind: "area"; total: number; lists: { slug: string; count: number }[]; start: StartPlace[]; dots: AreaDots }
  | { kind: "missing" }
  | { kind: "resting" };
export type AreaListState =
  | { kind: "list"; total: number; page: number; pages: number; places: ListedPlace[] }
  | { kind: "missing" }
  | { kind: "resting" };

type Db = Pick<Deps, "db">;
type Row = PlaceCard & { id: string; lat: number; lon: number; open_minutes: string | null };

const NAMES = new Intl.Collator("en", { numeric: true, ignorePunctuation: true });

async function liveId(db: Pool): Promise<number> {
  const live = await liveVersion(db);
  if (!live) throw new IndexNotReady("no live index version yet");
  return live.id;
}

/** The area's places, A to Z; a key settles equal names, so pages never repeat or skip one. */
async function placesIn(db: Pool, version: number, slug: string, box: Box): Promise<Row[]> {
  const b = searchBox(box);
  const { rows } = await db.query<Row>(
    `select id, key, name, categories, address, lat, lon, open_minutes::text as open_minutes from place
     where index_version = $1 and lat between $2 and $3 and lon between $4 and $5`,
    [version, b.south, b.north, b.west, b.east],
  );
  return rows
    .filter((r) => areaAt(r.lat, r.lon)?.slug === slug)
    .sort((a, b) => NAMES.compare(a.name, b.name) || (a.key < b.key ? -1 : 1));
}

/** The travel guide's words on each of these places that it describes, by place id. */
async function writtenUp(db: Pool, version: number, ids: string[]): Promise<Map<string, Snippet>> {
  const { rows } = await db.query(
    `select distinct on (place_id) place_id, id, text, source_id, source_ref from chunk
     where index_version = $1 and place_id = any($2) and kind = 'description' and source_id = 'wikivoyage'
     order by place_id, position, id`,
    [version, ids],
  );
  return new Map(
    rows.map((c) => [
      String(c.place_id),
      { chunkId: Number(c.id), text: c.text, highlights: [], attribution: attributionFor(c.source_id, c.source_ref) },
    ]),
  );
}

const round = (degrees: number) => Math.round(degrees * 1e5) / 1e5; // about a meter

/** An area's page. An area known by its address but with no place left is still a page. */
export async function loadArea(slug: string, deps: Db = {}): Promise<AreaState> {
  const area = areaBySlug(slug);
  if (!area) return { kind: "missing" };
  try {
    const db = deps.db ?? getPool();
    const version = await liveId(db);
    const places = await placesIn(db, version, slug, area.box);
    const texts = await writtenUp(db, version, places.map((p) => p.id));
    const counts = new Map<string, number>();
    const dots: AreaDots = {};
    for (const p of places) {
      const kind = kindOf(p.categories);
      counts.set(kind, (counts.get(kind) ?? 0) + 1);
      (dots[KINDS[kind].color] ??= []).push([round(p.lon), round(p.lat)]);
    }
    const start = places
      .flatMap((p) => {
        const snippet = texts.get(p.id);
        return snippet ? [{ place: placeCard(p), snippet, hours: weekFrom(p.open_minutes), lat: p.lat, lon: p.lon }] : [];
      })
      .sort((a, b) => b.snippet.text.length - a.snippet.text.length) // equal lengths stay A to Z
      .slice(0, START_HERE);
    const lists = AREA_LISTS.map((l) => ({ slug: l.slug, count: l.kind ? (counts.get(l.kind) ?? 0) : texts.size }));
    return { kind: "area", total: places.length, lists: lists.filter((l) => l.count > 0), start, dots };
  } catch (err) {
    return restingFor(err);
  }
}

/** A page of one of an area's lists: every place of a kind, or those the travel guide describes. */
export async function loadAreaList(slug: string, list: string, page: number, deps: Db = {}): Promise<AreaListState> {
  const area = areaBySlug(slug);
  const wanted = AREA_LISTS.find((l) => l.slug === list);
  if (!area || !wanted) return { kind: "missing" };
  try {
    const db = deps.db ?? getPool();
    const version = await liveId(db);
    const all = await placesIn(db, version, slug, area.box);
    const texts = wanted.kind ? new Map<string, Snippet>() : await writtenUp(db, version, all.map((p) => p.id));
    const places = all.filter((p) => (wanted.kind ? kindOf(p.categories) === wanted.kind : texts.has(p.id)));
    const pages = Math.ceil(places.length / AREA_PAGE_SIZE);
    if (page < 1 || page > pages) return { kind: "missing" };
    return {
      kind: "list",
      total: places.length,
      page,
      pages,
      places: places
        .slice((page - 1) * AREA_PAGE_SIZE, page * AREA_PAGE_SIZE)
        .map((p) => ({ place: placeCard(p), snippet: texts.get(p.id) ?? null, hours: weekFrom(p.open_minutes) })),
    };
  } catch (err) {
    return restingFor(err);
  }
}

/** How many places each area has, areas with none left out; null when they can't be read. */
export async function loadAreaCounts(deps: Db = {}): Promise<Record<string, number> | null> {
  try {
    const db = deps.db ?? getPool();
    const { rows } = await db.query<{ lat: number; lon: number }>(
      "select lat, lon from place where index_version = $1",
      [await liveId(db)],
    );
    const counts: Record<string, number> = {};
    for (const r of rows) {
      const slug = areaAt(r.lat, r.lon)?.slug;
      if (slug) counts[slug] = (counts[slug] ?? 0) + 1;
    }
    return counts;
  } catch (err) {
    console.error("site: area counts unreadable:", errorLogLine(err));
    return null;
  }
}

/** Resting while the database is; anything else is a fault for the error page. */
function restingFor(err: unknown): { kind: "resting" } {
  const state = stateFor(err);
  if (state.kind === "resting") return state;
  throw err;
}
