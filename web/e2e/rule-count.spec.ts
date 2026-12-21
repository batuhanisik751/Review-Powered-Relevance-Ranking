import { expect, test } from "@playwright/test";

import { countedByRule } from "../lib/site/rate-limit.mjs";

import { TWO_PAGE_QUERY } from "./fixtures";
import { bypassSiteOnly, deployedTarget } from "./deployed";
import { stubMapStyle } from "./map-stub";

// What one visit costs against the firewall's per-address limit (docs/PLAN.md 9.0): a visitor
// who opens the home page, searches, opens a place and goes back sends at most 5 requests the
// rule counts, so the limit leaves room for a long visit.

const target = deployedTarget();

test.beforeEach(async ({ context, page }) => {
  if (target) await bypassSiteOnly(context, target);
  await stubMapStyle(page); // no waiting on OpenFreeMap's servers (e2e/map-stub.ts)
});

test("a visit sends at most 5 requests the rate limit counts", async ({ page }) => {
  const origin = new URL(target?.baseURL ?? test.info().project.use.baseURL!).origin;
  const counted: string[] = [];
  page.on("request", (r) => {
    const url = new URL(r.url());
    if (url.origin === origin && countedByRule(url.pathname)) counted.push(url.pathname + url.search);
  });
  await page.goto("/");
  await page.getByRole("searchbox").first().fill(TWO_PAGE_QUERY);
  await page.keyboard.press("Enter");
  await expect(page.locator("main ol > li[id^='result-']").filter({ visible: true }).first()).toBeVisible();
  await page.locator("main ol > li[id^='result-'] a[href^='/place/']").filter({ visible: true }).first().click();
  await expect(page).toHaveURL(/\/place\//);
  await page.goBack();
  await expect(page).toHaveURL(/\/search\?/);
  // Time for any late request to start. Not "networkidle": going back this fast stops the place
  // page's map worker while its script loads, and Chrome never reports that request as finished.
  await page.waitForTimeout(1_500);
  expect(counted.length, counted.join("\n")).toBeLessThanOrEqual(5);
});
