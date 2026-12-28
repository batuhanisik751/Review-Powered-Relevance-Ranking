import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, inject, it, vi } from "vitest";

import { rolledBack } from "../../tests/rolled-back";

import { createPool } from "@/lib/db";

import { loadSimilar, SIMILAR_PLACES } from "./similar-data";

let seeded: Pool;
let empty: Pool;
let down: Pool;

beforeAll(() => {
  seeded = createPool(inject("databaseUrl"));
  empty = createPool(inject("emptyDatabaseUrl"));
  down = createPool("postgresql://x@127.0.0.1:1/x");
});

afterAll(async () => {
  await Promise.all([seeded.end(), empty.end(), down.end()]);
});

// Salem, where the seed has nothing.
const HERE = { lat: 42.5195, lon: -70.8967 };
type Row = { name: string; km?: number; like?: number; categories?: string[]; open?: string; text?: string };

/** A bakery "Me" and others `km` north of it, each `like` it (1: the same vector; null: none). */
async function similarTo(rows: Row[], me: Row = { name: "Me" }): Promise<Awaited<ReturnType<typeof loadSimilar>>> {
  return rolledBack(seeded, async (db) => {
    const live = (await db.query("select id from index_version where status = 'live'")).rows[0].id;
    for (const [i, r] of [me, ...rows].entries()) {
      const { rows: made } = await db.query(
        `insert into place (index_version, source_id, source_place_id, key, name, categories, address, lat, lon, data_as_of, opening_hours, open_minutes)
         values ($1, 'overture', $2, $3, $4, $5, $6, $7, $8, '2026-12-01', $9::text, $9::text::int4multirange) returning id`,
        [live, `s${i}`, `overture:s${i}`, r.name, r.categories ?? ["bakery"], `${i} Test St`, HERE.lat + (r.km ?? 0) / 111.2, HERE.lon, r.open],
      );
      const x = r.like ?? 1;
      const vec = `[${[x, Math.sqrt(1 - x * x), ...new Array(382).fill(0)].join(",")}]`;
      await db.query(
        `insert into chunk (index_version, place_id, kind, position, text, embedding, source_id, source_ref)
         values ($1, $2, 'profile', 0, $3, $4::vector, null, null)`,
        [live, made[0].id, r.name, Number.isNaN(x) ? null : vec],
      );
    }
    return loadSimilar("overture:s0", { db });
  });
}
const names = (s: Awaited<ReturnType<typeof loadSimilar>>) => s?.map((p) => p.place.name);

describe("more like this (decision F.40)", () => {
  it("lists places of the same kind, most alike first, with how far and when they are open", async () => {
    const found = await similarTo([
      { name: "Alike", km: 1, like: 0.9, open: "{[0,600)}" },
      { name: "Most alike", km: 1.5, like: 0.95 },
      { name: "A bar", km: 0.1, like: 0.99, categories: ["bar"] },
    ]);
    expect(names(found)).toEqual(["Most alike", "Alike"]);
    expect(found![1]).toEqual({
      place: { key: "overture:s1", name: "Alike", categories: ["bakery"], address: "1 Test St" },
      km: expect.closeTo(1, 2),
      hours: [[0, 600]],
    });
    expect(found![0].hours).toBeNull();
  });

  it("puts those nearby first, and fills up with ones farther away", async () => {
    const near = Array.from({ length: SIMILAR_PLACES - 1 }, (_, i) => ({ name: `Near ${"ABCDEF"[i]}`, km: 0.5, like: 0.5 - i / 100 }));
    const far = [{ name: "Far twin", km: 9, like: 0.99 }, { name: "Far cousin", km: 8, like: 0.9 }];
    expect(names(await similarTo([...far, ...near]))).toEqual([...near.map((p) => p.name), "Far twin"]);
    expect(names(await similarTo([...far, ...near, { name: "One more", km: 1.9, like: 0.1 }]))).not.toContain("Far twin");
  });

  it("finds the few of its kind however many others are more alike, by the first category that names a kind", async () => {
    const bars = Array.from({ length: 250 }, (_, i) => ({ name: `Bar ${i}`, km: 0.5, like: 0.99, categories: ["bar"] }));
    const found = await similarTo([
      ...bars,
      { name: "Bakery by its second", km: 1, like: 0.3, categories: ["restaurant", "bakery", "bar"] },
      { name: "Bar by its second", km: 1, like: 0.3, categories: ["restaurant", "bar", "bakery"] },
    ]);
    expect(names(found)).toEqual(["Bakery by its second"]);
    const plain = { name: "Me", categories: ["constructor", "vegan_restaurant"] };
    expect(names(await similarTo([{ name: "Plain", km: 1, categories: ["eat"] }, { name: "A bar", categories: ["bar"] }], plain))![0]).toBe("Plain");
  });

  it("a chain with hundreds of branches doesn't crowd the others out", async () => {
    const branches = Array.from({ length: 450 }, (_, i) => ({ name: i % 2 ? "ME" : `Me - Store ${i}`, km: 0.5 }));
    expect(names(await similarTo([...branches, { name: "Other", km: 1, like: 0.3 }]))).toEqual(["Other"]);
  });

  it("leaves out other branches of the place, and shows a chain once", async () => {
    const found = await similarTo(
      [
        { name: "MIKE'S PASTRY", km: 1 },
        { name: "Mike’s Pastry - Assembly Row", km: 1 },
        { name: "Mike's Pastrami", km: 1, like: 0.8 },
        { name: "Dough Co", km: 1, like: 0.7 },
        { name: "Dough Co", km: 0.2, like: 0.6 },
      ],
      { name: "Mike's Pastry" },
    );
    expect(names(found)).toEqual(["Mike's Pastrami", "Dough Co"]);
    expect(found![1].km).toBeCloseTo(1, 2);
    expect(names(await similarTo([{ name: "Mike's Pastry" }, { name: "Mike" }], { name: "Mike's Pastry - Assembly Row" }))).toEqual(["Mike"]);
  });

  it("a place alone in its kind, one with no vector, and one that isn't there have none", async () => {
    expect(await similarTo([{ name: "A bar", categories: ["bar"] }])).toEqual([]);
    expect(await similarTo([{ name: "Other" }], { name: "Me", like: Number.NaN })).toEqual([]);
    expect(names(await similarTo([{ name: "No vector", like: Number.NaN }, { name: "Other" }]))).toEqual(["Other"]);
    expect(await loadSimilar("overture:nobody", { db: seeded })).toEqual([]);
  });

  it("can't be read: null, so the page does without", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      expect(await loadSimilar("overture:s0", { db: down })).toBeNull();
      expect(await loadSimilar("overture:s0", { db: empty })).toBeNull();
    } finally {
      spy.mockRestore();
    }
  });
});
