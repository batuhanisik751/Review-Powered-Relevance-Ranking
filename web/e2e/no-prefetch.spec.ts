import { expect, type Page, test } from "@playwright/test";

import { TWO_PAGE_QUERY } from "./fixtures";

import { bypassSiteOnly, deployedTarget } from "./deployed";
import { stubMapStyle } from "./map-stub";

// Docs/PLAN.md 9.0: every request to the site counts against the firewall's per-address
// limit, and a prefetched results page would run a search the visitor never asked for.
// So no link or form prefetches: a page asks the site for itself and its static files only,
// even with every link scrolled into view and hovered.

const target = deployedTarget();

test.beforeEach(async ({ context, page }) => {
  if (target) await bypassSiteOnly(context, target);
  await stubMapStyle(page); // no waiting on OpenFreeMap's servers (e2e/map-stub.ts)
});

/** The site's own requests while `visit` runs, static files left out, as path + query. */
async function siteRequests(page: Page, visit: () => Promise<unknown>): Promise<string[]> {
  const origin = new URL(target?.baseURL ?? test.info().project.use.baseURL!).origin;
  const seen: string[] = [];
  page.on("request", (r) => {
    const url = new URL(r.url());
    if (url.origin !== origin) return;
    if (url.pathname.startsWith("/_next/static/") || /\.(m?js|css|woff2?|ico|png|svg)$/.test(url.pathname)) return;
    seen.push(url.pathname + url.search);
  });
  await visit();
  await page.waitForLoadState("networkidle");
  // Bring every link into view, then hover each one: the two moments Next prefetches.
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  for (const link of await page.locator("a[href^='/']").filter({ visible: true }).all()) {
    await link.hover();
  }
  await page.waitForTimeout(2_000);
  await page.waitForLoadState("networkidle");
  return seen;
}

test("a results page asks the site for nothing but itself", async ({ page }) => {
  const path = `/search?q=${TWO_PAGE_QUERY}`;
  expect(await siteRequests(page, () => page.goto(path))).toEqual([path]);
});

test("the home page asks the site for nothing but itself", async ({ page }) => {
  expect(await siteRequests(page, () => page.goto("/"))).toEqual(["/"]);
});

test("a neighborhood's page asks the site for nothing but itself", async ({ page }) => {
  const path = "/neighborhoods/charlestown";
  expect(await siteRequests(page, () => page.goto(path))).toEqual([path]);
});

test("a place page asks the site for nothing but itself", async ({ page }) => {
  await page.goto(`/search?q=${TWO_PAGE_QUERY}`);
  const href = await page.locator("main ol > li[id^='result-'] a[href^='/place/']").first().getAttribute("href");
  await page.goto("about:blank"); // so the results page's own requests are over
  expect(await siteRequests(page, () => page.goto(href!))).toEqual([href]);
});
