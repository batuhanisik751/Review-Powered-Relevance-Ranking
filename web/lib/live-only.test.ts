import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";

import { RETIRED_DATE, RETIRED_NAME } from "../tests/global-setup";

import { cities } from "./api/cities";
import { place } from "./api/place";
import { createPool, liveVersion } from "./db";
import { search } from "./search/search";
import type { SearchMode, SearchRequest } from "./search/types";

// A refresh keeps the version it replaced as retired (decision 8.6), so every query the
// site makes must read the live version only. The two-versions database holds the seed
// twice: live, and a retired copy whose names start with "Retired copy of " and whose
// dates are 1999. Its answers must match the one-version database's exactly: a query
// that forgets the live filter shows the copy (checklist E78).

let one: Pool;
let two: Pool;

beforeAll(() => {
  one = createPool(inject("databaseUrl"));
  two = createPool(inject("twoVersionsDatabaseUrl"));
});

afterAll(async () => {
  await Promise.all([one.end(), two.end()]);
});

const QUERIES: SearchRequest[] = [
  { q: "pizza" },
  { q: "vegan burger in downtown" },
  { q: "whiskey cocktail bar" },
  { q: "coffee", limit: 50 },
];
const MODES: SearchMode[] = ["hybrid", "lexical", "dense"];

describe("site queries read the live version only", () => {
  it("the database really holds a retired copy", async () => {
    const { rows } = await two.query(
      "select v.status, count(*)::int as n, bool_and(p.name like $1) as marked " +
        "from place p join index_version v on v.id = p.index_version group by v.status order by v.status",
      [`${RETIRED_NAME}%`],
    );
    expect(rows).toEqual([
      { status: "live", n: rows[0].n, marked: false },
      { status: "retired", n: rows[0].n, marked: true },
    ]);
    expect(rows[0].n).toBeGreaterThan(0);
  });

  it.each(MODES.flatMap((mode) => QUERIES.map((q) => ({ ...q, mode }))))("search $q ($mode)", async (request) => {
    const [expected, got] = await Promise.all([search(request, { db: one }), search(request, { db: two })]);
    const view = (r: typeof got) => ({ total: r.total, results: r.results.map((p) => [p.key, p.name]) });
    expect(view(got)).toEqual(view(expected));
  });

  it("place pages", async () => {
    const { results } = await search({ q: "pizza", limit: 50 }, { db: one });
    expect(results.length).toBeGreaterThan(0);
    for (const { key } of results) {
      const [expected, got] = await Promise.all([place(one, key), place(two, key)]);
      expect(got && "name" in got ? got.name : got).toEqual(expected && "name" in expected ? expected.name : expected);
      expect(got && "name" in got && got.name.startsWith(RETIRED_NAME)).toBe(false);
    }
    // A merged key still redirects to the live place.
    expect(await place(two, "osm:node/42")).toEqual(await place(one, "osm:node/42"));
  });

  it("the live version, its dates and the cities list", async () => {
    const live = await liveVersion(two);
    expect(Object.values(live!.dataAsOf)).not.toContain(RETIRED_DATE);
    expect(live!.dataAsOf).toEqual((await liveVersion(one))!.dataAsOf);
    const [expected, got] = await Promise.all([cities(one), cities(two)]);
    expect(got).toEqual(expected);
  });
});
