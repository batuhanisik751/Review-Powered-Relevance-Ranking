import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";

import { rolledBack } from "../../tests/rolled-back";

import { createPool } from "@/lib/db";

import { AREA_PAGE_SIZE, loadArea, loadAreaCounts, loadAreaList, START_HERE } from "./area-data";
import { areaAt } from "./areas";

let seeded: Pool;
let two: Pool;
let empty: Pool;
let down: Pool;

beforeAll(() => {
  seeded = createPool(inject("databaseUrl"));
  two = createPool(inject("twoVersionsDatabaseUrl"));
  empty = createPool(inject("emptyDatabaseUrl"));
  down = createPool("postgresql://x@127.0.0.1:1/x");
});

afterAll(async () => {
  await Promise.all([seeded.end(), two.end(), empty.end(), down.end()]);
});

// Spots in the North End (Salem Street) and in Cambridge, where the seed has nothing.
const NORTH_END = { lat: 42.3645, lon: -71.0555 };
const CAMBRIDGE = { lat: 42.3736, lon: -71.1189 };

type Row = { name: string; categories?: string[]; lat?: number; lon?: number; text?: string; open?: string };

/** Adds places to the live version, inside the test's own transaction. */
async function add(db: Pool, rows: Row[], at = NORTH_END): Promise<void> {
  const live = (await db.query("select id from index_version where status = 'live'")).rows[0].id;
  for (const [i, r] of rows.entries()) {
    const { rows: made } = await db.query(
      `insert into place (index_version, source_id, source_place_id, key, name, categories, address, lat, lon, data_as_of, opening_hours, open_minutes)
       values ($1, 'overture', $2, $3, $4, $5, $6, $7, $8, '2026-12-01', $9::text, $9::int4multirange) returning id`,
      [live, `t${i}`, `overture:t${i}`, r.name, r.categories ?? ["restaurant"], `${i} Test St`, r.lat ?? at.lat, r.lon ?? at.lon, r.open],
    );
    if (r.text) {
      await db.query(
        `insert into chunk (index_version, place_id, kind, position, text, source_id, source_ref)
         values ($1, $2, 'description', 0, $3, 'wikivoyage', 'Boston/North End#Test')`,
        [live, made[0].id, r.text],
      );
    }
  }
}

const inDb = <T>(fn: (db: Pool) => Promise<T>) => rolledBack(seeded, fn);

describe("a neighborhood's page", () => {
  it("counts its places by kind, in the page's order, without the kinds it has none of", async () => {
    await inDb(async (db) => {
      await add(db, [
        { name: "A", categories: ["bar"] },
        { name: "B", categories: ["cafe"] },
        { name: "C", categories: ["italian_restaurant"] },
        { name: "D", categories: ["bar"] },
      ]);
      const state = await loadArea("north-end", { db });
      if (state.kind !== "area") throw new Error(state.kind);
      expect(state.total).toBe(4);
      expect(state.lists).toEqual([
        { slug: "restaurants", count: 1 },
        { slug: "cafes", count: 1 },
        { slug: "bars", count: 2 },
      ]);
      expect(state.start).toEqual([]);
    });
  });

  it("starts with the places most is written about, with their text and its credit", async () => {
    await inDb(async (db) => {
      const rows = Array.from({ length: START_HERE + 2 }, (_, i) => ({ name: `Place ${i}`, text: "Good. ".repeat(i + 1).trim() }));
      await add(db, [...rows, { name: "Unwritten" }]);
      const state = await loadArea("north-end", { db });
      if (state.kind !== "area") throw new Error(state.kind);
      expect(state.start.map((s) => s.place.name)).toEqual(["Place 7", "Place 6", "Place 5", "Place 4", "Place 3", "Place 2"]);
      expect(state.start[0].snippet).toMatchObject({
        text: rows[7].text,
        highlights: [],
        attribution: { sourceId: "wikivoyage", url: "https://en.wikivoyage.org/wiki/Boston/North_End" },
      });
      expect(state.lists.at(-1)).toEqual({ slug: "travel-guide", count: START_HERE + 2 });
    });
  });

  it("puts a dot on the map for each place, by its kind's color", async () => {
    await inDb(async (db) => {
      await add(db, [{ name: "A", categories: ["bar"] }, { name: "B", categories: ["bakery"], lat: 42.36512345 }]);
      const state = await loadArea("north-end", { db });
      if (state.kind !== "area") throw new Error(state.kind);
      expect(state.dots).toEqual({ bar: [[-71.0555, 42.3645]], sweets: [[-71.0555, 42.36512]] });
    });
  });

  it("leaves out a place just across the border, though it is in the same box", async () => {
    await inDb(async (db) => {
      const across = { lat: 42.3625, lon: -71.0585 };
      expect(areaAt(across.lat, across.lon)?.slug).toBe("downtown");
      await add(db, [{ name: "In" }, { name: "Across", ...across }]);
      const state = await loadArea("north-end", { db });
      expect(state).toMatchObject({ kind: "area", total: 1 });
    });
  });

  it("is missing for an address that names no area", async () => {
    for (const slug of ["nowhere", "", "North-End", "__proto__"]) {
      expect(await loadArea(slug, { db: seeded }), slug).toEqual({ kind: "missing" });
    }
  });

  it("is still a page when a refresh leaves it with no place", async () => {
    const state = await loadArea("cohasset", { db: seeded });
    expect(state).toEqual({ kind: "area", total: 0, lists: [], start: [], dots: {} });
  });

  it("rests while the database is down or being built", async () => {
    expect(await loadArea("north-end", { db: down })).toEqual({ kind: "resting" });
    expect(await loadArea("north-end", { db: empty })).toEqual({ kind: "resting" });
  });
});

describe("a neighborhood's lists", () => {
  it("hold every place of the kind, A to Z as people sort names", async () => {
    await inDb(async (db) => {
      const names = ["zeta", "Émile's", "Bar 10", "Bar 9", "\"Alibi\"", "eastern"];
      await add(db, [...names.map((name) => ({ name, categories: ["bar"] })), { name: "Cafe", categories: ["cafe"] }]);
      const state = await loadAreaList("north-end", "bars", 1, { db });
      if (state.kind !== "list") throw new Error(state.kind);
      expect(state.places.map((p) => p.place.name)).toEqual(["\"Alibi\"", "Bar 9", "Bar 10", "eastern", "Émile's", "zeta"]);
      expect(state).toMatchObject({ total: 6, page: 1, pages: 1 });
      expect(Object.keys(state.places[0].place).sort()).toEqual(["address", "categories", "key", "name"]);
    });
  });

  it("come in pages, each place on exactly one, and end where they end", async () => {
    await inDb(async (db) => {
      const n = AREA_PAGE_SIZE + 3;
      await add(db, Array.from({ length: n }, () => ({ name: "Same Name", categories: ["bar"] })), CAMBRIDGE);
      const keys: string[] = [];
      for (const page of [1, 2]) {
        const state = await loadAreaList("cambridge", "bars", page, { db });
        if (state.kind !== "list") throw new Error(state.kind);
        expect(state).toMatchObject({ total: n, page, pages: 2 });
        keys.push(...state.places.map((p) => p.place.key));
      }
      expect(new Set(keys).size).toBe(n);
      expect(await loadAreaList("cambridge", "bars", 3, { db })).toEqual({ kind: "missing" });
    });
  });

  it("have each place's hours, and so does the page's start (decision F.35)", async () => {
    await inDb(async (db) => {
      const text = "Words.";
      await add(db, [{ name: "A", open: "{[480,900)}", text }, { name: "B", open: "{}", text }, { name: "C", text }]);
      const list = await loadAreaList("north-end", "restaurants", 1, { db });
      if (list.kind !== "list") throw new Error(list.kind);
      expect(list.places.map((p) => p.hours)).toEqual([[[480, 900]], [], null]);
      const area = await loadArea("north-end", { db });
      if (area.kind !== "area") throw new Error(area.kind);
      expect(area.start.map((p) => p.hours)).toEqual([[[480, 900]], [], null]);
    });
  });

  it("show the travel guide's words in its own list", async () => {
    await inDb(async (db) => {
      await add(db, [{ name: "B", text: "Long words here." }, { name: "A", text: "Words." }, { name: "C" }]);
      const state = await loadAreaList("north-end", "travel-guide", 1, { db });
      if (state.kind !== "list") throw new Error(state.kind);
      expect(state.places.map((p) => [p.place.name, p.snippet?.text])).toEqual([["A", "Words."], ["B", "Long words here."]]);
    });
  });

  it("are missing when nothing is in them, or the address is wrong", async () => {
    for (const [slug, list, page] of [
      ["north-end", "bars", 1],
      ["north-end", "travel-guide", 1],
      ["north-end", "constructor", 1],
      ["nowhere", "bars", 1],
      ["north-end", "bars", 0],
    ] as const) {
      expect(await loadAreaList(slug, list, page, { db: seeded }), `${slug}/${list}/${page}`).toEqual({ kind: "missing" });
    }
  });

  it("rest while the database is down", async () => {
    expect(await loadAreaList("north-end", "bars", 1, { db: down })).toEqual({ kind: "resting" });
  });
});

describe("how many places each area has", () => {
  it("agrees with the areas' own pages", async () => {
    await inDb(async (db) => {
      const before = (await loadAreaCounts({ db }))!;
      await add(db, [{ name: "A" }, { name: "B" }, { name: "C", ...CAMBRIDGE }]);
      const counts = (await loadAreaCounts({ db }))!;
      expect(counts["north-end"]).toBe((before["north-end"] ?? 0) + 2);
      expect(counts.cambridge).toBe((before.cambridge ?? 0) + 1);
      for (const [slug, n] of Object.entries(counts)) {
        const state = await loadArea(slug, { db });
        expect(state.kind === "area" && state.total, slug).toBe(n);
      }
    });
  });

  it("is null while the database is down", async () => {
    expect(await loadAreaCounts({ db: down })).toBeNull();
  });

  it("and every list read the live version only", async () => {
    const [one, both] = await Promise.all([loadAreaCounts({ db: seeded }), loadAreaCounts({ db: two })]);
    expect(Object.keys(one!).length).toBeGreaterThan(0);
    expect(both).toEqual(one);
    // The two databases number their texts apart.
    const plain = (state: unknown) => JSON.parse(JSON.stringify(state, (k, v) => (k === "chunkId" ? 0 : v)));
    for (const slug of Object.keys(one!)) {
      expect(plain(await loadArea(slug, { db: two })), slug).toEqual(plain(await loadArea(slug, { db: seeded })));
      const state = await loadArea(slug, { db: two });
      if (state.kind !== "area") throw new Error(state.kind);
      for (const { slug: list } of state.lists) {
        const got = await loadAreaList(slug, list, 1, { db: two });
        if (got.kind !== "list") throw new Error(got.kind);
        expect(got.places.filter((p) => p.place.name.startsWith("Retired")), `${slug}/${list}`).toEqual([]);
      }
    }
  });
});
