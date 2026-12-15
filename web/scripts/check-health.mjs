#!/usr/bin/env node
// The health check, every hour (.github/workflows/health.yml): the site, its database, the
// data's age, whether search can use the live version's model, the day's searches against
// the budget (a spent budget or a flood) and the day before's (a flood), and the gate, seen
// from outside. It fails with the problems listed, and the workflow opens an issue for the
// owner. The bypass secret goes only to SITE_URL's own origin, and no redirect is
// followed, so it can't travel on to another host.
//
//   SITE_URL=https://… SITE_GATED=true VERCEL_AUTOMATION_BYPASS_SECRET=… node scripts/check-health.mjs
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

const DAY_MS = 86_400_000;
const MAX_AGE_DAYS = 62; // two monthly refreshes missed
const TIMEOUT_MS = 30_000; // a cold database takes a few seconds to wake
// The flood mark (config/usage.json, beside the checkout the workflow runs from).
const USAGE = new URL("../../config/usage.json", import.meta.url);

const isObject = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
const answered = (status) => (status === 0 ? "couldn't be reached" : `answered ${status}`);

/**
 * What's wrong, if anything, from the three answers: `/` without the secret (`gate`, a
 * status), and `/api/v1/health` and `/api/v1/health?db=1` with it. A body that wasn't
 * JSON is passed as its text; a request that got no answer has status 0.
 *
 * @param {{gate: number, app: {status: number, body: unknown}, db: {status: number, body: unknown}}} input
 * @param {Date} today
 * @param {{gated: boolean, maxAgeDays: number, floodPerDay: number}} opts
 * @returns {{ok: boolean, problems: string[]}}
 */
export function assessHealth(input, today, opts) {
  const { gate, app, db } = input;
  const problems = [];

  if (opts.gated && gate >= 200 && gate < 300) {
    problems.push(`the gate is open: / answered ${gate} without the bypass secret`);
  }
  if (!opts.gated && gate !== 200) problems.push(`the site isn't public: / ${answered(gate)}`);

  // Behind the gate, a redirect means Vercel sent the check to its login: the secret is wrong.
  if (opts.gated && app.status >= 300 && app.status < 400) {
    problems.push(
      `the bypass secret didn't get past the gate: /api/v1/health answered ${app.status} ` +
        "(is VERCEL_AUTOMATION_BYPASS_SECRET current?)",
    );
    return { ok: false, problems };
  }

  if (app.status !== 200) problems.push(`the site is down: /api/v1/health ${answered(app.status)}`);
  else if (!isObject(app.body)) problems.push("/api/v1/health didn't answer JSON");
  else if (app.body.status !== "ok") problems.push(`the site is down: /api/v1/health said ${JSON.stringify(app.body)}`);

  if (db.status !== 200) {
    const code = isObject(db.body) && isObject(db.body.error) ? db.body.error.code : null;
    problems.push(`the database is down: /api/v1/health?db=1 ${answered(db.status)}${code ? ` (${code})` : ""}`);
  } else if (!isObject(db.body)) {
    problems.push("/api/v1/health?db=1 didn't answer JSON");
  } else if (db.body.db !== "ok") {
    problems.push(`the database is down: /api/v1/health?db=1 said db ${JSON.stringify(db.body.db)}`);
  } else {
    if (db.body.search === "keyword_only") {
      problems.push(
        `search is keyword-only: the live index was built with ${db.body.embedModel}, which this deployment ` +
          `doesn't ship (roll back the code too, or refresh; RUNBOOK "The data")`,
      );
    }
    const dates = Object.entries(isObject(db.body.dataAsOf) ? db.body.dataAsOf : {});
    if (dates.length === 0) {
      problems.push("/api/v1/health?db=1 gave no data dates");
    } else {
      const [source, asOf] = dates.reduce((oldest, d) => (String(d[1]) < String(oldest[1]) ? d : oldest));
      const days = Math.floor((today.getTime() - Date.parse(asOf)) / DAY_MS);
      if (Number.isNaN(days)) {
        problems.push(`/api/v1/health?db=1 gave ${source} a date that isn't one: ${JSON.stringify(asOf)}`);
      } else if (days > opts.maxAgeDays) {
        problems.push(
          `the data is ${days} days old: ${source} as of ${asOf} ` +
            `(the limit is ${opts.maxAgeDays}; did the monthly refresh run?)`,
        );
      }
    }
    problems.push(...budgetProblems(db.body.searchBudget, opts.floodPerDay));
    problems.push(...yesterdayProblems(db.body.searchBudgetYesterday, opts.floodPerDay));
  }
  return { ok: problems.length === 0, problems };
}

/** A spent budget (search is keyword-only until midnight UTC), or a flood: more searches
 * past the budget in one day than `floodPerDay`. */
function budgetProblems(budget, floodPerDay) {
  if (!isObject(budget) || !Number.isInteger(budget.used) || !Number.isInteger(budget.limit)) {
    return ['/api/v1/health?db=1 gave no search budget: the site cannot count searches, so all are keyword-only (migration 0006, then engine db grant-site; RUNBOOK "The health check")'];
  }
  const { used, limit } = budget;
  const problems = [];
  if (used >= limit) {
    problems.push(`today's search budget is spent: ${used} of ${limit} full searches; search is keyword-only until midnight UTC`);
  }
  if (used - limit > floodPerDay) {
    problems.push(`a flood: ${used - limit} keyword-only searches past the budget today (RUNBOOK "A flood")`);
  }
  return problems;
}

/** A flood on the UTC day before (E91): its last runs may have been dropped. Its spent
 * budget is over, so not a problem; a site that doesn't report the day is passed. */
function yesterdayProblems(budget, floodPerDay) {
  if (!isObject(budget) || !Number.isInteger(budget.used) || !Number.isInteger(budget.limit)) return [];
  const past = budget.used - budget.limit;
  if (past <= floodPerDay) return [];
  return [`a flood yesterday (${budget.day}): ${past} keyword-only searches past the budget (RUNBOOK "A flood")`];
}

/** One GET to the site: no redirect followed; the text parsed as JSON when it is JSON. */
async function get(url, headers) {
  let res;
  try {
    res = await fetch(url, { headers, redirect: "manual", signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch {
    return { status: 0, body: null };
  }
  const text = await res.text();
  try {
    return { status: res.status, body: JSON.parse(text) };
  } catch {
    return { status: res.status, body: text };
  }
}

async function main() {
  const raw = process.env.SITE_URL?.trim();
  if (!raw || !raw.startsWith("https://")) {
    console.error("SITE_URL must be the site's https:// address (a repository variable)");
    return 2;
  }
  const site = new URL(raw).origin;
  if (process.env.SITE_GATED !== "true" && process.env.SITE_GATED !== "false") {
    console.error('SITE_GATED must be "true" or "false" (a repository variable)');
    return 2;
  }
  const gated = process.env.SITE_GATED === "true";
  const secret = process.env.VERCEL_AUTOMATION_BYPASS_SECRET?.trim();
  if (gated && !secret) {
    console.error("SITE_GATED is true, so VERCEL_AUTOMATION_BYPASS_SECRET must be set (a repository secret)");
    return 2;
  }
  const headers = secret ? { "x-vercel-protection-bypass": secret } : {};
  const gate = (await get(`${site}/`, {})).status;
  const app = await get(`${site}/api/v1/health`, headers);
  const db = await get(`${site}/api/v1/health?db=1`, headers);
  const floodPerDay = JSON.parse(readFileSync(USAGE, "utf8")).keywordOnlyFloodPerDay;
  const opts = { gated, maxAgeDays: MAX_AGE_DAYS, floodPerDay };
  const { ok, problems } = assessHealth({ gate, app, db }, new Date(), opts);
  if (ok) {
    const asOf = Object.entries(db.body.dataAsOf)
      .map(([source, date]) => `${source} ${date}`)
      .join(", ");
    const { used, limit } = db.body.searchBudget;
    const before = db.body.searchBudgetYesterday;
    console.log(
      `healthy: ${site} is up${gated ? " and gated" : ""}, index version ${db.body.indexVersion}, ` +
        `data as of ${asOf}, ${used} of ${limit} full searches today` +
        (isObject(before) ? `, ${before.used} yesterday` : ""),
    );
    return 0;
  }
  for (const p of problems) console.log(process.env.GITHUB_ACTIONS ? `::error::${p}` : p);
  return 1;
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main();
}
