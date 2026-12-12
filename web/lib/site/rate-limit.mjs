// The site's one rate-limit rule (Hobby allows one per project), as data (docs/PLAN.md 9.0):
// every path counts against an address's limit except the files the CDN serves without the
// app. scripts/firewall-rule.mjs prints it for Vercel's firewall API; the browser suite
// checks what one visit costs against it (e2e/rule-count.spec.ts). No import.meta here:
// Playwright loads this file as CommonJS.

/** What the rule leaves out: Next's built files, and every file in web/public (one, the map
 * worker: lib/site/map.ts MAP_WORKER_PATH). The site uses no next/image and has no favicon,
 * so /_next/image and /favicon.ico reach the app and stay counted. */
export const STATIC_PATHS = [
  { op: "pre", value: "/_next/static/" },
  { op: "eq", value: "/maplibre-gl-worker.mjs" },
];

/** Whether the rule counts a request for this path. */
export function countedByRule(pathname) {
  return !STATIC_PATHS.some((s) => (s.op === "pre" ? pathname.startsWith(s.value) : pathname === s.value));
}

// Hobby: "Minimum: 10s, Maximum: 10mins" (docs/DECISIONS.md 8.10).
export const WINDOW_MIN = 10;
export const WINDOW_MAX = 600;

/** The rules.update body for Vercel's firewall API. */
export function ruleUpdate({ limit, window, id }) {
  return {
    action: "rules.update",
    id,
    value: {
      name: "Rate limit every page",
      description: `${limit} requests per ${window} s per IP on every path but static files (docs/RUNBOOK.md "The firewall rule")`,
      active: true,
      conditionGroup: [{ conditions: STATIC_PATHS.map((s) => ({ type: "path", op: s.op, value: s.value, neg: true })) }],
      action: {
        mitigate: {
          action: "rate_limit",
          actionDuration: null,
          rateLimit: { action: "rate_limit", algo: "fixed_window", keys: ["ip"], limit, window },
        },
      },
    },
  };
}
