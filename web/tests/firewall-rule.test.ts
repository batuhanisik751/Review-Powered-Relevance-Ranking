import { spawnSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { MAP_WORKER_PATH } from "../lib/site/map";
import { countedByRule, STATIC_PATHS } from "../lib/site/rate-limit.mjs";

// The one rate-limit rule Hobby allows (docs/PLAN.md 9.0, owner's choice 2026-12-11): every
// path but the static files counts against an address's limit.

const SCRIPT = path.join(__dirname, "..", "scripts", "firewall-rule.mjs");
const PUBLIC = path.join(__dirname, "..", "public");

function run(...args: string[]) {
  return spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8" });
}

type Condition = { type: string; op: string; value: string; neg?: boolean };

/** How Vercel matches one condition group: every condition holds (pre = starts with). */
function vercelMatches(conditions: Condition[], pathname: string): boolean {
  return conditions.every((c) => {
    expect(c.type).toBe("path");
    const hit = c.op === "pre" ? pathname.startsWith(c.value) : c.op === "eq" ? pathname === c.value : null;
    if (hit === null) throw new Error(`unexpected op ${c.op}`);
    return c.neg ? !hit : hit;
  });
}

// No next/image and no favicon here, so those two paths reach the app and are counted.
const COUNTED = ["/", "/search", "/about", "/how-it-works", "/place/osm:node/1", "/api/v1/search", "/api/v1/feedback", "/api/v1/health", "/nowhere", "/_next/image", "/favicon.ico"];
const NOT_COUNTED = ["/_next/static/chunks/x.js", "/_next/static/media/font.woff2", MAP_WORKER_PATH];

describe("countedByRule", () => {
  it("counts pages and the API", () => {
    for (const p of COUNTED) expect(countedByRule(p), p).toBe(true);
  });

  it("leaves out the static files, every file in web/public among them", () => {
    for (const p of NOT_COUNTED) expect(countedByRule(p), p).toBe(false);
    // web/public is filled by next.config.ts at build; a fresh clone may not have it yet.
    for (const file of existsSync(PUBLIC) ? readdirSync(PUBLIC) : []) expect(countedByRule(`/${file}`), file).toBe(false);
  });
});

describe("firewall-rule.mjs", () => {
  it("prints the update for Vercel's firewall API, with the limit and window given", () => {
    // Made-up numbers: the real ones are kept in docs/private/firewall-rule.md.
    const res = run("--limit", "40", "--window", "300", "--id", "rule_example");
    expect(res.status, res.stderr).toBe(0);
    const body = JSON.parse(res.stdout);
    expect(body.action).toBe("rules.update");
    expect(body.id).toBe("rule_example");
    expect(body.value.active).toBe(true);
    expect(body.value.action).toEqual({
      mitigate: {
        action: "rate_limit",
        actionDuration: null,
        rateLimit: { action: "rate_limit", algo: "fixed_window", keys: ["ip"], limit: 40, window: 300 },
      },
    });
    expect(body.value.conditionGroup).toHaveLength(1);
    expect(body.value.name).toBe("Rate limit every page");
    expect(body.value.conditionGroup[0].conditions).toHaveLength(STATIC_PATHS.length);
  });

  it("matches on Vercel exactly the paths countedByRule counts", () => {
    const { conditions } = JSON.parse(run("--limit", "40", "--window", "300", "--id", "r").stdout).value.conditionGroup[0];
    for (const p of [...COUNTED, ...NOT_COUNTED]) expect(vercelMatches(conditions, p), p).toBe(countedByRule(p));
  });

  it("refuses a window Hobby doesn't allow, a limit under 1, or no rule id", () => {
    // Hobby: "Minimum: 10s, Maximum: 10mins" (docs/DECISIONS.md 8.10).
    for (const args of [
      ["--limit", "40", "--window", "601", "--id", "r"],
      ["--limit", "40", "--window", "9", "--id", "r"],
      ["--limit", "0", "--window", "300", "--id", "r"],
      ["--limit", "40", "--window", "300"],
    ]) {
      const res = run(...args);
      expect(res.status, args.join(" ")).toBe(2);
      expect(res.stdout, args.join(" ")).toBe("");
    }
  });
});
