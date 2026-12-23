import { Client, Pool } from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";

import { rolledBack } from "../../tests/rolled-back";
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
import seed from "../../../tests/fixtures/search_seed.json";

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
    // Every seeded place but the one 30 km out is in the box, so dense returns those 6. The
    // names come from the fixture: other test files add places to this database for a moment.
    expect(dense.map((c) => nameOf(c.placeId)).sort()).toEqual(
      seed.places.map((p) => p.name).filter((n) => n !== "Far Field Vegan Burger").sort(),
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

  it("searchBox of a named area uses the request's area margin", () => {
    const pq = parseQuery("pizza in the north end", CITIES);
    if (!pq.area) throw new Error("north end is not an area in config/gazetteer.json");
    const area = { ...AREA, marginKm: 3 };
    expect(searchBox(pq, { ...WEIGHTS, area })).toEqual(
      boxAround(pq.area, areaRadiusKm(pq.area) + 3),
    );
  });

  it("mean3 averages a place's best chunks", async () => {
    // A throwaway experiment version: place A has chunks at cosine 0.9, 0.7, 0.5 and 0.1
    // from the query vector, place B one chunk at 0.6.
    const unit = (cos: number) => {
      const v = new Array(384).fill(0);
      v[0] = cos;
      v[1] = Math.sqrt(1 - cos * cos);
      return `[${v.join(",")}]`;
    };
    const made = await db.query(
      "insert into index_version (embed_model, dim, status) values ('minilm', 384, 'experiment') returning id",
    );
    const v = Number(made.rows[0].id);
    try {
      const at = { lat: DEFAULT_CITY.center[0], lon: DEFAULT_CITY.center[1] };
      const places = await db.query(
        `insert into place (index_version, key, source_id, source_place_id, name, lat, lon, data_as_of)
         values ($1, 'test:a', 'osm', 'a', 'Place A', $2, $3, '2026-12-09'),
                ($1, 'test:b', 'osm', 'b', 'Place B', $2, $3, '2026-12-09')
         returning id, key`,
        [v, at.lat, at.lon],
      );
      const id = Object.fromEntries(places.rows.map((r) => [r.key, Number(r.id)]));
      const chunks: [number, number][] = [
        [id["test:a"], 0.9],
        [id["test:a"], 0.7],
        [id["test:a"], 0.5],
        [id["test:a"], 0.1],
        [id["test:b"], 0.6],
      ];
      for (const [placeId, cos] of chunks) {
        await db.query(
          "insert into chunk (place_id, index_version, kind, text, embedding) values ($1, $2, 'profile', $3, $4::vector)",
          [placeId, v, `chunk ${cos}`, unit(cos)],
        );
      }
      const query = new Float32Array(384);
      query[0] = 1;
      const pq = parseQuery("anything", CITIES);
      const scores = async (chunkAggregation: "best" | "mean3") =>
        Object.fromEntries(
          (await denseCandidates(db, query, pq, v, 10, { ...WEIGHTS, chunkAggregation })).map(
            (c) => [c.placeId, c.score],
          ),
        );
      const mean3 = await scores("mean3");
      expect(mean3[id["test:a"]]).toBeCloseTo(0.7, 5);
      expect(mean3[id["test:b"]]).toBeCloseTo(0.6, 5);
      const best = await scores("best");
      expect(best[id["test:a"]]).toBeCloseTo(0.9, 5);
      expect(best[id["test:b"]]).toBeCloseTo(0.6, 5);
      // The place's best chunk is still the evidence shown.
      const [first] = await denseCandidates(db, query, pq, v, 10, { ...WEIGHTS, chunkAggregation: "mean3" });
      const text = await db.query("select text from chunk where id = $1", [first.bestChunkId]);
      expect(text.rows[0].text).toBe("chunk 0.9");
    } finally {
      await db.query("delete from index_version where id = $1", [v]);
    }
  });

  it("searchBox with a radius is cut to it, on a 0.01 degree grid", () => {
    const point = { lat: 42.351234, lon: -71.061234 };
    const pq = parseQuery("coffee", CITIES);
    const box = searchBox(pq, WEIGHTS, { point, radiusKm: 0.5 });
    // Snapped outward, so the SQL never carries the exact location.
    for (const edge of box) expect(Number(edge.toFixed(2))).toBe(edge);
    const exact = boxAround(point, 0.5);
    expect(box[0]).toBeLessThanOrEqual(exact[0]);
    expect(box[1]).toBeLessThanOrEqual(exact[1]);
    expect(box[2]).toBeGreaterThanOrEqual(exact[2]);
    expect(box[3]).toBeGreaterThanOrEqual(exact[3]);
    expect(box[3] - box[1]).toBeLessThan(exact[3] - exact[1] + 0.0201);
    // A radius that doesn't reach the city leaves nothing to search.
    const away = searchBox(pq, WEIGHTS, { point: { lat: 40.7, lon: -74 }, radiusKm: 1 });
    expect(away[0] > away[2] || away[1] > away[3]).toBe(true);
  });

  it("searchBox widens the city by the request's free radius", () => {
    const pq = parseQuery("pizza", CITIES);
    expect(searchBox(pq)).toEqual(widenedBox(DEFAULT_CITY, WEIGHTS.freeRadiusKm));
    expect(searchBox(pq, { ...WEIGHTS, freeRadiusKm: 1 })).toEqual(widenedBox(DEFAULT_CITY, 1));
  });
});

describe("the vector query's own time limit", () => {
  it("waits out a vector query slower than the site's statement limit, and only that query", async () => {
    // On a Neon compute that just woke, the first vector query reads the HNSW index from
    // storage, nearly 3 s, against the site role's 3 s limit (E81). Here a lock on chunk, in
    // the empty test database no other test reads chunk from, makes the query that slow.
    const url = inject("emptyDatabaseUrl");
    const strict = new Pool({ connectionString: url, statement_timeout: 300, max: 1 });
    const holder = new Client({ connectionString: url });
    await holder.connect();
    let release: ReturnType<typeof setTimeout> | undefined;
    try {
      await holder.query("begin");
      await holder.query("lock table chunk in access exclusive mode");
      release = setTimeout(() => void holder.query("rollback").catch(() => {}), 1000);
      const pq = parseQuery("anything", CITIES);
      await expect(denseCandidates(strict, new Float32Array(384).fill(1), pq, 1)).resolves.toEqual([]);
      const { rows } = await strict.query("show statement_timeout");
      expect(rows[0].statement_timeout).toBe("300ms");
    } finally {
      clearTimeout(release);
      await holder.query("rollback").catch(() => {});
      await holder.end();
      await strict.end();
    }
  }, 15_000);
});

describe("filters keep only places known to have a feature (decision F.30)", () => {
  const vec = () => {
    const v = new Float32Array(384);
    v[0] = 1;
    return v;
  };
  const pq = parseQuery("burger pizza cafe bar noodles repair", CITIES);
  async function both(tx: Pool, has: string[], k?: number, openAt?: number) {
    const lexical = await lexicalCandidates(tx, pq, version, k, WEIGHTS, undefined, { has, openAt });
    const dense = await denseCandidates(tx, vec(), pq, version, k, WEIGHTS, undefined, { has, openAt });
    return [lexical, dense].map((list) => list.map((c) => c.place.name).sort());
  }
  const set = (tx: Pool, name: string, attributes: object) =>
    tx.query("update place set attributes = $1 where name = $2", [JSON.stringify(attributes), name]);

  it("in both lists, all of the features at once", async () => {
    await rolledBack(db, async (tx) => {
      expect(await both(tx, ["wifi"])).toEqual([["Corner Byte Cafe"], ["Corner Byte Cafe"]]);
      expect(await both(tx, ["outdoor_seating", "wifi"])).toEqual([["Corner Byte Cafe"], ["Corner Byte Cafe"]]);
      expect(await both(tx, ["takeout", "wifi"])).toEqual([[], []]);
    });
  });

  it("never one whose data says no, only in part, or nothing", async () => {
    await rolledBack(db, async (tx) => {
      await set(tx, "Corner Byte Cafe", { wheelchair: "limited", wifi: false });
      await set(tx, "Slice Theory Pizza", { wheelchair: "no" });
      await set(tx, "Green Patty Burger Bar", { wheelchair: "yes" });
      expect(await both(tx, ["wheelchair"])).toEqual([["Green Patty Burger Bar"], ["Green Patty Burger Bar"]]);
      expect(await both(tx, ["wifi"])).toEqual([[], []]);
    });
  });

  it("counts vegan food as vegetarian, but not the other way round", async () => {
    await rolledBack(db, async (tx) => {
      await set(tx, "Corner Byte Cafe", { vegetarian: true });
      const all = ["Corner Byte Cafe", "Green Patty Burger Bar"];
      expect(await both(tx, ["vegetarian"])).toEqual([all, all]);
      expect(await both(tx, ["vegan"])).toEqual([["Green Patty Burger Bar"], ["Green Patty Burger Bar"]]);
    });
  });

  it("finds a place that wouldn't make the unfiltered top k", async () => {
    await rolledBack(db, async (tx) => {
      const [lexical, dense] = await both(tx, [], 1);
      expect([...lexical, ...dense]).not.toContain("Lantern Room");
      await set(tx, "Lantern Room", { delivery: true });
      expect(await both(tx, ["delivery"], 1)).toEqual([["Lantern Room"], ["Lantern Room"]]);
    });
  });

  it("open now, only places whose hours say so for the whole quarter hour (decision F.36)", async () => {
    await rolledBack(db, async (tx) => {
      const [burger, cafe, pizza] = ["Green Patty Burger Bar", "Corner Byte Cafe", "Slice Theory Pizza"];
      const open = async (day: number, hour: number, minute: number, names: string[], has: string[] = []) => {
        const lists = await both(tx, has, undefined, day * 1440 + hour * 60 + minute);
        expect(lists, `day ${day} at ${hour}:${minute}`).toEqual([names, names]);
      };
      await open(1, 12, 0, [cafe, burger]); // Tuesday noon: the noodle house's hours aren't understood
      await open(1, 16, 45, [cafe, burger]);
      await open(1, 17, 0, [burger, pizza]); // one closes as the other opens
      await open(1, 1, 45, [burger, pizza]); // Monday's late night
      await open(1, 2, 0, [burger]);
      await open(0, 1, 0, [burger, pizza]); // Sunday's, on Monday morning
      await open(6, 23, 45, [burger, pizza]); // the week's last quarter hour
      await open(5, 13, 45, [cafe, burger]);
      await open(5, 14, 0, [burger]); // the cafe closes at 14:10, within this quarter hour
      await open(1, 12, 0, [cafe], ["wifi"]);
      await open(1, 17, 0, [], ["wifi"]);
    });
  });
});
