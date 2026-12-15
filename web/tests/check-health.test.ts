import { spawnSync } from "node:child_process";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { assessHealth } from "../scripts/check-health.mjs";

const SCRIPT = path.join(__dirname, "..", "scripts", "check-health.mjs");

function run(env: Record<string, string>) {
  const clean = { PATH: process.env.PATH ?? "", NODE_ENV: "test" as const };
  return spawnSync(process.execPath, [SCRIPT], { env: { ...clean, ...env }, encoding: "utf8" });
}

describe("check-health.mjs settings", () => {
  // These stop before any request, so they never reach the network.
  it("refuses a SITE_URL that isn't https", () => {
    const res = run({ SITE_URL: "http://example.test", SITE_GATED: "false" });
    expect(res.status).toBe(2);
    expect(res.stderr).toContain("SITE_URL must be the site's https:// address");
  });

  it("refuses a SITE_GATED that isn't true or false", () => {
    const res = run({ SITE_URL: "https://example.test", SITE_GATED: "True" });
    expect(res.status).toBe(2);
    expect(res.stderr).toContain('SITE_GATED must be "true" or "false"');
  });

  it("refuses to check a gated site without the bypass secret", () => {
    const res = run({ SITE_URL: "https://example.test", SITE_GATED: "true" });
    expect(res.status).toBe(2);
    expect(res.stderr).toContain("VERCEL_AUTOMATION_BYPASS_SECRET must be set");
  });
});

// The health check's verdict (Phase 8 Task 8, Phase 9): what the site, the database, the data's age and
// the gate look like from outside, as a list of problems for the failure email.

const TODAY = new Date("2026-12-10T12:00:00Z");
const OPTS = { gated: true, maxAgeDays: 62, floodPerDay: 5000 };
const DATA = { osm: "2026-12-10", overture: "2026-11-18", wikivoyage: "2026-12-07" };
const BUDGET = { day: "2026-12-10", used: 120, limit: 800 };
const DB_BODY = {
  status: "ok",
  db: "ok",
  indexVersion: 2,
  dataAsOf: DATA,
  embedModel: "minilm",
  search: "hybrid",
  searchBudget: BUDGET,
};

function input(over: Partial<{ gate: number; app: object; db: object }> = {}) {
  return {
    gate: 302,
    app: { status: 200, body: { status: "ok" } },
    db: { status: 200, body: DB_BODY },
    ...over,
  } as Parameters<typeof assessHealth>[0];
}

/** The answers with the day's count of searches set to `used` (or the budget left out). */
function withBudget(budget: object | null | undefined) {
  const body: Record<string, unknown> = { ...DB_BODY, searchBudget: budget };
  if (budget === undefined) delete body.searchBudget;
  return input({ db: { status: 200, body } });
}

describe("assessHealth", () => {
  it("passes when all is well", () => {
    expect(assessHealth(input(), TODAY, OPTS)).toEqual({ ok: true, problems: [] });
  });

  it("says search is keyword-only", () => {
    const body = { ...DB_BODY, embedModel: "arctic-s", search: "keyword_only" };
    expect(assessHealth(input({ db: { status: 200, body } }), TODAY, OPTS)).toEqual({
      ok: false,
      problems: [
        "search is keyword-only: the live index was built with arctic-s, which this deployment doesn't ship " +
          '(roll back the code too, or refresh; RUNBOOK "The data")',
      ],
    });
  });

  it("passes with full searches left today", () => {
    expect(assessHealth(withBudget({ ...BUDGET, used: 799 }), TODAY, OPTS)).toEqual({ ok: true, problems: [] });
  });

  it("says today's search budget is spent", () => {
    expect(assessHealth(withBudget({ ...BUDGET, used: 800 }), TODAY, OPTS)).toEqual({
      ok: false,
      problems: ["today's search budget is spent: 800 of 800 full searches; search is keyword-only until midnight UTC"],
    });
    // 5,000 searches past the budget is a busy day, not yet a flood.
    expect(assessHealth(withBudget({ ...BUDGET, used: 5800 }), TODAY, OPTS).problems).toHaveLength(1);
  });

  // The day before (E91): a run late in a day can be dropped, so the next day's first runs
  // also look at the day that ended. A flood there is reported; a spent budget there is
  // over (the budget has renewed), so it isn't.
  it("says a flood happened the day before", () => {
    const db = { status: 200, body: { ...DB_BODY, searchBudgetYesterday: { day: "2026-12-09", used: 5801, limit: 800 } } };
    expect(assessHealth(input({ db }), TODAY, OPTS)).toEqual({
      ok: false,
      problems: ['a flood yesterday (2026-12-09): 5001 keyword-only searches past the budget (RUNBOOK "A flood")'],
    });
  });

  it("passes with the day before's budget spent, or not given (a site from before it was reported)", () => {
    const spent = { status: 200, body: { ...DB_BODY, searchBudgetYesterday: { day: "2026-12-09", used: 800, limit: 800 } } };
    expect(assessHealth(input({ db: spent }), TODAY, OPTS)).toEqual({ ok: true, problems: [] });
    const none = { status: 200, body: { ...DB_BODY, searchBudgetYesterday: null } };
    expect(assessHealth(input({ db: none }), TODAY, OPTS)).toEqual({ ok: true, problems: [] });
  });

  it("says a flood is on when searches past the budget pass the flood mark", () => {
    expect(assessHealth(withBudget({ ...BUDGET, used: 5801 }), TODAY, OPTS)).toEqual({
      ok: false,
      problems: [
        "today's search budget is spent: 5801 of 800 full searches; search is keyword-only until midnight UTC",
        'a flood: 5001 keyword-only searches past the budget today (RUNBOOK "A flood")',
      ],
    });
  });

  it("says when health gave no search budget", () => {
    const problem =
      '/api/v1/health?db=1 gave no search budget: the site cannot count searches, so all are keyword-only (migration 0006, then engine db grant-site; RUNBOOK "The health check")';
    for (const budget of [undefined, null, { day: "2026-12-10", used: "many", limit: 800 }]) {
      expect(assessHealth(withBudget(budget), TODAY, OPTS), JSON.stringify(budget)).toEqual({
        ok: false,
        problems: [problem],
      });
    }
  });

  it("says the site is down", () => {
    const res = assessHealth(input({ app: { status: 503, body: { error: { code: "internal" } } } }), TODAY, OPTS);
    expect(res).toEqual({ ok: false, problems: ["the site is down: /api/v1/health answered 503"] });
  });

  it("says when the site can't be reached at all", () => {
    const app = { status: 0, body: null };
    expect(assessHealth(input({ app }), TODAY, OPTS).problems).toEqual([
      "the site is down: /api/v1/health couldn't be reached",
    ]);
  });

  it("says the bypass secret was refused when the gate redirects the checks", () => {
    const login = { status: 302, body: "" };
    expect(assessHealth(input({ app: login, db: login }), TODAY, OPTS).problems).toEqual([
      "the bypass secret didn't get past the gate: /api/v1/health answered 302 (is VERCEL_AUTOMATION_BYPASS_SECRET current?)",
    ]);
  });

  it("says the database is down", () => {
    const db = { status: 503, body: { error: { code: "db_unavailable", message: "Search is resting." } } };
    expect(assessHealth(input({ db }), TODAY, OPTS).problems).toEqual([
      "the database is down: /api/v1/health?db=1 answered 503 (db_unavailable)",
    ]);
  });

  it("names the oldest source when the data is too old", () => {
    const body = { ...DB_BODY, dataAsOf: { ...DATA, overture: "2026-10-01" } };
    expect(assessHealth(input({ db: { status: 200, body } }), TODAY, OPTS).problems).toEqual([
      "the data is 70 days old: overture as of 2026-10-01 (the limit is 62; did the monthly refresh run?)",
    ]);
  });

  it("says the gate is open while the site should be gated", () => {
    expect(assessHealth(input({ gate: 200 }), TODAY, OPTS).problems).toEqual([
      "the gate is open: / answered 200 without the bypass secret",
    ]);
  });

  it("says the site is still gated once it should be public", () => {
    expect(assessHealth(input({ gate: 302 }), TODAY, { ...OPTS, gated: false }).problems).toEqual([
      "the site isn't public: / answered 302",
    ]);
  });

  it("says when an answer isn't JSON", () => {
    const db = { status: 200, body: "<!DOCTYPE html><html>…</html>" };
    expect(assessHealth(input({ db }), TODAY, OPTS).problems).toEqual([
      "/api/v1/health?db=1 didn't answer JSON",
    ]);
  });
});
