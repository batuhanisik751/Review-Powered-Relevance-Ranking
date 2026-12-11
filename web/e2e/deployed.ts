// Running the browser suites against a deployed site (make e2e-deployed). E2E_BASE_URL names
// the deployment; the site is behind Vercel Authentication, so every request to it carries
// the bypass secret from the repo's .env.deploy (docs/RUNBOOK.md). Only the site's own
// requests carry it: the map's tiles and anything else on another host never see it.
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { parseEnv } from "node:util";

import type { APIRequestContext, APIResponse, BrowserContext } from "@playwright/test";

import { sitePlacePath } from "../lib/site/paths";
import { AWKWARD_PATH, TWO_PAGE_QUERY } from "./fixtures";

export const BYPASS_HEADER = "x-vercel-protection-bypass";
const ENV_DEPLOY = path.resolve(__dirname, "../../.env.deploy");

export type DeployedTarget = { baseURL: string; secret: string };

/** The deployed site under test, or null for a local run. */
export function deployedTarget(): DeployedTarget | null {
  const raw = process.env.E2E_BASE_URL?.trim();
  if (!raw) return null;
  const url = new URL(raw);
  if (url.protocol !== "https:") throw new Error("E2E_BASE_URL must start with https://");
  const secret = existsSync(ENV_DEPLOY)
    ? parseEnv(readFileSync(ENV_DEPLOY, "utf8")).VERCEL_AUTOMATION_BYPASS_SECRET?.trim()
    : undefined;
  if (!secret) throw new Error(".env.deploy has no VERCEL_AUTOMATION_BYPASS_SECRET (docs/RUNBOOK.md)");
  return { baseURL: url.origin, secret };
}

/**
 * The origins the header was added for, in this worker. Playwright doesn't show a header a
 * route added in `request.allHeaders()`, so the smoke test checks this instead.
 */
export const bypassedOrigins = new Set<string>();

/** Adds the bypass header to the site's own requests, and to nothing else. */
export async function bypassSiteOnly(context: BrowserContext, target: DeployedTarget): Promise<void> {
  await context.route(`${target.baseURL}/**`, (route) => {
    const origin = new URL(route.request().url()).origin;
    if (origin !== target.baseURL) return route.fallback();
    bypassedOrigins.add(origin);
    return route.continue({ headers: { ...route.request().headers(), [BYPASS_HEADER]: target.secret } });
  });
}

/**
 * A place page to visit: the first result of a pizza search on a deployed site, whose data
 * isn't the e2e seed; the seed's awkward key locally.
 *
 * The request carries the secret, so it follows no redirect (Playwright would send the
 * header on to the next host), and a failure's message has the secret taken out: Playwright
 * prints every request header in a failed request's call log.
 */
export async function placePath(
  request: APIRequestContext,
  target: DeployedTarget | null = deployedTarget(),
): Promise<string> {
  if (!target) return AWKWARD_PATH;
  let res: APIResponse;
  try {
    res = await request.get(`${target.baseURL}/api/v1/search?q=${TWO_PAGE_QUERY}`, {
      headers: { [BYPASS_HEADER]: target.secret },
      maxRedirects: 0,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    throw new Error(`a place to visit: the search failed: ${message.replaceAll(target.secret, "[secret]")}`);
  }
  if (!res.ok()) throw new Error(`a place to visit: the search answered HTTP ${res.status()}`);
  const first = (await res.json()).results?.[0];
  if (!first?.key) throw new Error("a place to visit: the search returned no places");
  return sitePlacePath(first.key);
}
