import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";

import { rolledBack } from "../../tests/rolled-back";
import { createPool } from "../db";
import { budgetToday, claimSearch, FULL_SEARCHES_PER_DAY, utcDay } from "./budget";

// Runs against the seeded rprr_web_test database. Claims for a test's own day run in a
// transaction that is rolled back, so other test files' searches never see them.

let db: Pool;

beforeAll(() => {
  db = createPool(inject("databaseUrl"));
});

afterAll(async () => {
  await db.end();
});

describe("utcDay", () => {
  it("is the date in UTC, whatever the offset the time was written with", () => {
    expect(utcDay(new Date("2026-12-11T23:59:59Z"))).toBe("2026-12-11");
    expect(utcDay(new Date("2026-12-12T00:00:00Z"))).toBe("2026-12-12");
    // 20:00 in Boston is 01:00 the next day in UTC.
    expect(utcDay(new Date("2026-12-11T20:00:00-05:00"))).toBe("2026-12-12");
  });
});

describe("claimSearch", () => {
  it("counts one unit a claim, and full searches stop at the limit", async () => {
    // A day far from today: every other test file's searches count on the real date.
    await rolledBack(db, async (tx) => {
      expect(await claimSearch(tx, "2097-03-01", 2)).toEqual({ used: 1, limit: 2, full: true });
      expect(await claimSearch(tx, "2097-03-01", 2)).toEqual({ used: 2, limit: 2, full: true });
      expect(await claimSearch(tx, "2097-03-01", 2)).toEqual({ used: 3, limit: 2, full: false });
    });
  });

  it("starts again at midnight UTC", async () => {
    await rolledBack(db, async (tx) => {
      await claimSearch(tx, utcDay(new Date("2097-03-01T23:59:59Z")), 1);
      await claimSearch(tx, utcDay(new Date("2097-03-01T23:59:59Z")), 1);
      expect(await claimSearch(tx, utcDay(new Date("2097-03-02T00:00:00Z")), 1)).toEqual({
        used: 1,
        limit: 1,
        full: true,
      });
    });
  });

  it("gives exactly the limit's worth of full searches when claims arrive at once", async () => {
    // Separate connections, so the claims really race; a day no other test uses.
    const day = "2099-01-01";
    try {
      const claims = await Promise.all(Array.from({ length: 20 }, () => claimSearch(db, day, 5)));
      expect(claims.filter((c) => c.full)).toHaveLength(5);
      expect(Math.max(...claims.map((c) => c.used))).toBe(20);
      expect(await budgetToday(db, day, 5)).toEqual({ day, used: 20, limit: 5 });
    } finally {
      await db.query("delete from search_budget where day = $1", [day]);
    }
  });
});

describe("budgetToday", () => {
  it("is zero on a day with no searches", async () => {
    expect(await budgetToday(db, "2098-06-01", 800)).toEqual({ day: "2098-06-01", used: 0, limit: 800 });
  });
});

// The suite's own searches claim units of the real day (about 80 a run) against the real
// budget (decision 9.1): past it, later tests would silently go keyword-only. The test
// databases keep the real days at 0 (tests/global-setup.ts); counting is tested on days far
// from now, above.
describe("the test databases", () => {
  it("never spend today's budget", async () => {
    await rolledBack(db, async (tx) => {
      const today = utcDay(new Date());
      let last: Awaited<ReturnType<typeof claimSearch>> | undefined;
      for (let i = 0; i <= FULL_SEARCHES_PER_DAY; i++) last = await claimSearch(tx, today);
      expect(last?.full).toBe(true);
      expect(await budgetToday(tx, today)).toMatchObject({ used: 0 });
    });
  });
});

