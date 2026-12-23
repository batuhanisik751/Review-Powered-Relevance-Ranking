import path from "node:path";

import { expect, test } from "@playwright/test";
import { Pool } from "pg";

import { e2eDatabaseUrl } from "./db.mjs";
import { deployedTarget } from "./deployed";

// Pages served without running a function (docs/PLAN.md 9.0): home, About, How search
// works, Saved places, the shared list page and the list of neighborhoods come from the build, and a
// place's or neighborhood's page from the cache after its first visit. Under
// `next start` the answer says so in x-nextjs-cache; production's check reads Vercel's own
// header (docs/RUNBOOK.md).

test.skip(!!deployedTarget(), "local only: Vercel reports its cache in x-vercel-cache");

for (const path of ["/", "/about", "/how-it-works", "/saved", "/list", "/neighborhoods", "/robots.txt"]) {
  test(`${path} comes from the build`, async ({ request }) => {
    const res = await request.get(path);
    expect(res.status()).toBe(200);
    expect(res.headers()["x-nextjs-cache"]).toBe("HIT");
  });
}

for (const [name, path] of [
  ["a place page", "/place/overture:e2e-03"],
  ["a neighborhood's page", "/neighborhoods/downtown"],
  ["a neighborhood's list", "/neighborhoods/downtown/restaurants"],
]) {
  test(`${name} comes from the cache after its first visit`, async ({ request }) => {
    const first = await request.get(path);
    expect(first.status()).toBe(200);
    const second = await request.get(path);
    expect(second.status()).toBe(200);
    expect(second.headers()["x-nextjs-cache"]).toBe("HIT");
    expect(await second.text()).toBe(await first.text());
  });
}

// The two other answers a place page gives, rendered once and then from the cache too.
test("a missing place is a 404, first and from the cache", async ({ request }) => {
  for (let i = 0; i < 2; i++) {
    const res = await request.get("/place/overture:no-such-place");
    expect(res.status(), `visit ${i + 1}`).toBe(404);
  }
});

test("a merged key redirects to its place, first and from the cache", async ({ request }) => {
  const db = new Pool({ connectionString: e2eDatabaseUrl(path.resolve(__dirname, "..", "..")) });
  try {
    await db.query(
      "insert into place_source (place_id, index_version, source_id, source_place_id) " +
        "select p.id, p.index_version, 'osm', 'node/77001' from place p join index_version v " +
        "on v.id = p.index_version and v.status = 'live' where p.key = 'overture:e2e-03'",
    );
    for (let i = 0; i < 2; i++) {
      const res = await request.get("/place/osm:node/77001", { maxRedirects: 0 });
      expect(res.status(), `visit ${i + 1}`).toBe(308);
      expect(res.headers().location, `visit ${i + 1}`).toBe("/place/overture:e2e-03");
    }
  } finally {
    await db.query("delete from place_source where source_id = 'osm' and source_place_id = 'node/77001'");
    await db.end();
  }
});
