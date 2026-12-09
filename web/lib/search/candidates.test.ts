import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";

import { createPool, liveVersion } from "../db";
import { embedQuery } from "../embed";
import {
  MAX_KEYWORDS,
  denseCandidates,
  keywordText,
  lexicalCandidates,
  searchBox,
} from "./candidates";
import { AREA, CITIES, DEFAULT_CITY, WEIGHTS, areaRadiusKm } from "./config";
import { boxAround, haversineKm, widenedBox } from "./geo";
import { parseQuery } from "./parse";

// Runs against the seeded rprr_web_test database (tests/global-setup.ts).

let db: Pool;
let version: number;
const names = new Map<number, string>();
const nameOf = (id: number) => names.get(id);

beforeAll(async () => {
  db = createPool(inject("databaseUrl"));
  const live = await liveVersion(db);
  if (!live) throw new Error("the seed has no live version");
  version = live.id;
  const { rows } = await db.query("select id, name from place where index_version = $1", [version]);
  for (const row of rows) names.set(Number(row.id), row.name);
});

afterAll(async () => {
  await db.end();
});

describe("candidates", () => {
  it("lexical finds the place whose text has the words", async () => {
    const pq = parseQuery("whiskey cocktail bar for a quiet date", CITIES);
    const cands = await lexicalCandidates(db, pq, version);
    expect(nameOf(cands[0].placeId)).toBe("Lantern Room");
    expect(cands.map((c) => c.rank)).toEqual(cands.map((_, i) => i + 1));
    expect(cands.every((c) => c.source === "lexical")).toBe(true);
    // The best chunk is the description, which has the words; the profile has only "bar".
    const { rows } = await db.query("select kind from chunk where id = $1", [cands[0].bestChunkId]);
    expect(rows[0].kind).toBe("description");
  });

  it("lexical handles a stopword-only query", async () => {
    expect(await lexicalCandidates(db, parseQuery("the and of a", CITIES), version)).toEqual([]);
    expect(await lexicalCandidates(db, parseQuery("", CITIES), version)).toEqual([]);
  });

  it("dense returns each place once with its best chunk", async () => {
    const pq = parseQuery("candlelit spot with jazz and whiskey", CITIES);
    const cands = await denseCandidates(db, await embedQuery(pq.matchText), pq, version);
    const ids = cands.map((c) => c.placeId);
    expect(new Set(ids).size).toBe(ids.length);
    expect(nameOf(cands[0].placeId)).toBe("Lantern Room");
    const { rows } = await db.query("select kind from chunk where id = $1", [cands[0].bestChunkId]);
    expect(rows[0].kind).toBe("description");
    const scores = cands.map((c) => c.score);
    expect(scores).toEqual([...scores].sort((a, b) => b - a));
    expect(cands.map((c) => c.rank)).toEqual(cands.map((_, i) => i + 1));
  }, 30_000);

  it("candidates stay inside the widened city box", async () => {
    const pq = parseQuery("vegan burger", CITIES);
    const lexical = await lexicalCandidates(db, pq, version);
    const dense = await denseCandidates(db, await embedQuery(pq.matchText), pq, version);
    expect(nameOf(lexical[0].placeId)).toBe("Green Patty Burger Bar");
    // Every seeded place but the one 30 km out is in the box, so dense returns those 6.
    expect(dense.map((c) => nameOf(c.placeId)).sort()).toEqual(
      [...names.values()].filter((n) => n !== "Far Field Vegan Burger").sort(),
    );
    for (const c of [...lexical, ...dense]) {
      expect(nameOf(c.placeId)).not.toBe("Far Field Vegan Burger");
    }
  }, 30_000);

  it("searchBox of a named area is its radius plus the margin", () => {
    const pq = parseQuery("pizza in the north end", CITIES);
    if (!pq.area) throw new Error("north end is not an area in config/gazetteer.json");
    const box = searchBox(pq);
    expect(box).toEqual(boxAround(pq.area, areaRadiusKm(pq.area) + AREA.marginKm));
    const [minLon, minLat, maxLon] = box;
    const half = areaRadiusKm(pq.area) + AREA.marginKm;
    expect(haversineKm(pq.area, { lat: minLat, lon: pq.area.lon })).toBeCloseTo(half, 2);
    expect(haversineKm(pq.area, { lat: pq.area.lat, lon: minLon })).toBeCloseTo(half, 2);
    expect(maxLon).toBeGreaterThan(pq.area.lon);
  });

  it("full-text search uses at most MAX_KEYWORDS distinct words", () => {
    expect(keywordText("the vegan and the vegan burger of boston")).toBe("vegan burger boston");
    const many = Array.from({ length: 40 }, (_, i) => `word${i}`);
    expect(keywordText(many.join(" ")).split(" ")).toEqual(many.slice(0, MAX_KEYWORDS));
    expect(keywordText("the of and")).toBe("");
  });

  it("searchBox widens the city by the request's free radius", () => {
    const pq = parseQuery("pizza", CITIES);
    expect(searchBox(pq)).toEqual(widenedBox(DEFAULT_CITY, WEIGHTS.freeRadiusKm));
    expect(searchBox(pq, { freeRadiusKm: 1 })).toEqual(widenedBox(DEFAULT_CITY, 1));
  });
});
