import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

// After a rollback or a refresh, the runbook promises the site catches up within an hour
// (docs/RUNBOOK.md, "Rolling back"). The cached pages (lib/site/cached.ts) must therefore
// refresh at least hourly: Next's "hours" profile refreshes after 1 hour, "days" after 1 day.
const ALLOWED = new Set(["minutes", "hours"]);

describe("the cached pages' lifetimes", () => {
  it("refresh within an hour of a new live version", () => {
    const src = readFileSync(path.join(__dirname, "..", "lib", "site", "cached.ts"), "utf8");
    const profiles = [...src.matchAll(/cacheLife\(\s*"([a-z]+)"\s*\)/g)].map((m) => m[1]);
    expect(profiles.length).toBeGreaterThan(0);
    expect(profiles.filter((p) => !ALLOWED.has(p))).toEqual([]);
    expect(src).not.toMatch(/cacheLife\(\s*\{/); // a custom lifetime would get past the check above
  });
});
