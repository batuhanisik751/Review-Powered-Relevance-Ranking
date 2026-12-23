import { NextRequest } from "next/server";
import type { Pool } from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, inject, it, vi } from "vitest";

import { createPool } from "@/lib/db";

import { rolledBack } from "../../../../tests/rolled-back";

import { GET, POST } from "./route";

// POST /api/v1/places looks up the places of a shared list (decision F.27). The keys come in the
// body, so a list never sits in a URL or a request log.

const state = vi.hoisted(() => ({ db: undefined as Pool | undefined }));
vi.mock("@/lib/db", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/db")>();
  return { ...real, getPool: () => state.db };
});

let seeded: Pool;
let empty: Pool;

beforeAll(() => {
  seeded = createPool(inject("databaseUrl"));
  empty = createPool(inject("emptyDatabaseUrl"));
  state.db = seeded;
});

afterEach(() => {
  state.db = seeded;
});

afterAll(async () => {
  await Promise.all([seeded.end(), empty.end()]);
});

const PIZZA = "overture:seed-pizza";

async function ask(body: unknown) {
  const res = await POST(
    new NextRequest("http://localhost/api/v1/places", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  );
  return { status: res.status, cache: res.headers.get("cache-control"), body: await res.json() };
}

/** Another seeded place's key. */
async function otherKey(): Promise<string> {
  const { rows } = await seeded.query(
    "select p.key from place p join index_version v on v.id = p.index_version and v.status = 'live' " +
      "where p.key <> $1 order by p.key limit 1",
    [PIZZA],
  );
  return rows[0].key;
}

describe("POST /api/v1/places", () => {
  it("gives each place's name, kind, address and rating, in the order asked, never cached", async () => {
    const other = await otherKey();
    const a = await ask({ keys: [other, PIZZA] });
    expect(a.status).toBe(200);
    expect(a.cache).toBe("no-store");
    expect(a.body.places.map((p: { key: string }) => p.key)).toEqual([other, PIZZA]);
    expect(Object.keys(a.body.places[1]).sort()).toEqual(["address", "categories", "hours", "key", "name", "visitorRating"]);
    expect(a.body.places[1]).toMatchObject({ name: "Slice Theory Pizza", visitorRating: { count: 0, average: null } });
    expect(a.body.places[1].hours).toHaveLength(8); // every night, Sunday's cut by the week's end (decision F.35)
    expect(a.body.missing).toEqual([]);
  });

  it("lists the keys no place has any more", async () => {
    const a = await ask({ keys: ["osm:node/1", PIZZA, "nonsense", ":x"] });
    expect(a.body.places).toHaveLength(1);
    expect(a.body.missing).toEqual(["osm:node/1", "nonsense", ":x"]);
  });

  it("gives a merged key's place once, however many of its keys are asked", async () => {
    await rolledBack(seeded, async (db) => {
      const { rows } = await db.query(
        "select p.id, p.index_version from place p join index_version v on v.id = p.index_version " +
          "and v.status = 'live' where p.key = $1",
        [PIZZA],
      );
      await db.query(
        "insert into place_source (place_id, index_version, source_id, source_place_id) values ($1, $2, 'osm', 'node/77')",
        [rows[0].id, rows[0].index_version],
      );
      state.db = db;
      const a = await ask({ keys: ["osm:node/77", PIZZA, PIZZA] });
      expect(a.body.places.map((p: { key: string }) => p.key)).toEqual([PIZZA]);
      expect(a.body.missing).toEqual([]);
    });
  });

  it("finds a key whose accents were sent in the other Unicode form", async () => {
    await rolledBack(seeded, async (db) => {
      await db.query(
        "update place set key = $1 where key = $2 and index_version = (select id from index_version where status = 'live')",
        ["wikivoyage:X#Café".normalize("NFC"), PIZZA],
      );
      state.db = db;
      const a = await ask({ keys: ["wikivoyage:X#Café".normalize("NFD")] });
      expect(a.body.places).toHaveLength(1);
      expect(a.body.missing).toEqual([]);
    });
  });

  it.each([
    [{}],
    [{ keys: [] }],
    [{ keys: "osm:node/1" }],
    [{ keys: [7] }],
    [{ keys: [""] }],
    [{ keys: ["x".repeat(201)] }],
    [{ keys: Array.from({ length: 31 }, (_, i) => `osm:node/${i}`) }],
    [[]],
  ])("refuses %j with 422", async (body) => {
    const a = await ask(body);
    expect(a.status).toBe(422);
    expect(a.body.error.code).toBe("validation_failed");
  });

  it("answers 503 with no live version, and takes no GET, which would put a list in a URL", async () => {
    state.db = empty;
    expect((await ask({ keys: [PIZZA] })).status).toBe(503);
    expect((await GET()).status).toBe(405);
  });
});
