import { expect, type Locator, type Page, test } from "@playwright/test";

import { bypassSiteOnly, deployedTarget } from "./deployed";
import { TWO_PAGE_QUERY } from "./fixtures";
import { stubMapStyle } from "./map-stub";

const target = deployedTarget();

test.beforeEach(async ({ context }) => {
  if (target) await bypassSiteOnly(context, target);
});

type Shifts = { __shift: number };

/** The layout shift, as Lighthouse's CLS counts it, of a page whose scripts come late. */
async function shiftOf(page: Page, path: string, ready: Locator): Promise<number> {
  // Adds up every layout shift the visitor didn't cause, as Lighthouse's CLS does.
  await page.addInitScript(() => {
    const w = window as unknown as Shifts;
    w.__shift = 0;
    new PerformanceObserver((list) => {
      for (const e of list.getEntries() as unknown as { value: number; hadRecentInput: boolean }[]) {
        if (!e.hadRecentInput) w.__shift += e.value;
      }
    }).observe({ type: "layout-shift", buffered: true });
  });
  // Holds the scripts back so the server's page is painted before they run, as on a slow
  // phone. Lighthouse measured 0.069 on desktop and up to 0.169 on mobile before the fix.
  await page.route("**/_next/static/chunks/**", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 700));
    await route.fallback();
  });
  await page.goto(path);
  await expect(ready).toBeVisible();
  return page.evaluate(
    () =>
      new Promise<number>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve((window as unknown as Shifts).__shift))),
      ),
  );
}

test("the results don't move when the page's scripts load", async ({ page }) => {
  const ready = page.getByRole("button", { name: "Use my location" });
  expect(await shiftOf(page, `/search?q=${TWO_PAGE_QUERY}`, ready)).toBeLessThan(0.01);
});

test("a place's page doesn't move when it says whether the place is open", async ({ page }) => {
  test.skip(!!target, "local only: needs the e2e seed's places");
  await stubMapStyle(page);
  await page.clock.setFixedTime(new Date("2027-01-05T17:00:00Z"));
  const ready = page.getByText("Open until 10 PM", { exact: true });
  expect(await shiftOf(page, "/place/overture:e2e-02", ready)).toBeLessThan(0.01);
});

test("nothing moves when the saved lists show", async ({ page }) => {
  await page.addInitScript(() => {
    const place = (n: number) => ({ key: `osm:node/${n}`, name: `Place ${n}`, categories: ["cafe"], address: "1 Main St" });
    const places = [1, 2, 3, 4, 5].map((n) => ({ ...place(n), list: "want", at: n }));
    localStorage.setItem("bostonbites-saved", JSON.stringify({ v: 1, places }));
  });
  const ready = page.getByRole("heading", { name: "Want to try (5)" });
  expect(await shiftOf(page, "/saved", ready)).toBeLessThan(0.01);
});

test("a neighborhood's page doesn't move when its map shows", async ({ page }) => {
  await stubMapStyle(page);
  const ready = page.getByRole("region", { name: "Map of Charlestown" }).locator(".maplibregl-canvas");
  expect(await shiftOf(page, "/neighborhoods/charlestown", ready)).toBeLessThan(0.01);
});
