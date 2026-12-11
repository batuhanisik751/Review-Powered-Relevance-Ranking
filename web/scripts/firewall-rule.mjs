#!/usr/bin/env node
// Prints the update for Vercel's firewall API that sets the site's one rate-limit rule
// (lib/site/rate-limit.mjs, docs/PLAN.md 9.0); docs/RUNBOOK.md "The firewall rule"
// says how to apply it, and docs/private/firewall-rule.md keeps the numbers and the rule's id.
//
//   node scripts/firewall-rule.mjs --limit <requests> --window <seconds> --id <rule id>
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { ruleUpdate, WINDOW_MAX, WINDOW_MIN } from "../lib/site/rate-limit.mjs";

function parse(argv) {
  const opts = {};
  for (let i = 0; i < argv.length; i += 2) {
    const [flag, value] = [argv[i], argv[i + 1]];
    if (!["--limit", "--window", "--id"].includes(flag) || value === undefined) return null;
    opts[flag.slice(2)] = value;
  }
  const limit = Number(opts.limit);
  const window = Number(opts.window);
  if (!Number.isInteger(limit) || limit < 1) return null;
  if (!Number.isInteger(window) || window < WINDOW_MIN || window > WINDOW_MAX) return null;
  if (!opts.id) return null;
  return { limit, window, id: opts.id };
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const opts = parse(process.argv.slice(2));
  if (!opts) {
    console.error(
      `usage: node scripts/firewall-rule.mjs --limit <requests, 1 or more> --window <seconds, ${WINDOW_MIN}-${WINDOW_MAX}> --id <rule id>`,
    );
    process.exit(2);
  }
  console.log(JSON.stringify(ruleUpdate(opts), null, 2));
}
