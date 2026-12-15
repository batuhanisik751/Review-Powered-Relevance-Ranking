import { expect, test } from "@playwright/test";

import { bypassSiteOnly, deployedTarget } from "./deployed";
import { TWO_PAGE_QUERY } from "./fixtures";

const target = deployedTarget();

test.beforeEach(async ({ context }) => {
  if (target) await bypassSiteOnly(context, target);
});

type Shifts = { __shift: number };

test("the results don't move when the page's scripts load", async ({ page }) => {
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
  await page.goto(`/search?q=${TWO_PAGE_QUERY}`);
  await expect(page.getByRole("button", { name: "Use my location" })).toBeVisible();
  const shift = await page.evaluate(
    () =>
      new Promise<number>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve((window as unknown as Shifts).__shift))),
      ),
  );
  expect(shift).toBeLessThan(0.01);
});
