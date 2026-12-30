import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

import { bypassSiteOnly, deployedTarget, placePath } from "./deployed";
import { TWO_PAGE_QUERY, UNCOVERED_QUERY } from "./fixtures";

const target = deployedTarget();

test.beforeEach(async ({ context }) => {
  if (target) await bypassSiteOnly(context, target);
});

// WCAG 2.2 AA (decision 7.1): zero serious or critical axe violations on every page, at
// desktop and phone widths, by day and at night (night mode follows the device until a choice
// is saved, decision F.16, so emulating the device's setting shows each).
const PAGES = [
  ["home", "/"],
  ["results", `/search?q=${TWO_PAGE_QUERY}`],
  ["results lacking a feature", "/search?q=pizza+with+wifi+and+takeout"],
  ["results with filters on", `/search?q=${TWO_PAGE_QUERY}&has=takeout%2Cdelivery`],
  ["places open now", `/search?q=${TWO_PAGE_QUERY}&open=now`],
  ["a place with hours", "/place/overture:e2e-02"],
  ["filters that leave nothing", `/search?q=${TWO_PAGE_QUERY}&has=delivery%2Cgluten_free%2Cwheelchair%2Cwifi`],
  ["not covered", `/search?q=${encodeURIComponent(UNCOVERED_QUERY)}`],
  ["place", ""], // from placePath: the seed's awkward key locally, a real place when deployed
  ["how it works", "/how-it-works"],
  ["about", "/about"],
  ["saved, empty", "/saved"],
  ["shared list, no list", "/list"],
  ["neighborhoods", "/neighborhoods"],
  ["results around a T stop", "/search?q=cafe+near+South+Station"],
  ["a neighborhood", "/neighborhoods/charlestown"],
  ["a neighborhood's list", "/neighborhoods/charlestown/travel-guide"],
  ["404", "/nowhere"],
] as const;
const WIDTHS = [
  [1280, 800],
  [375, 812],
] as const;
const SCHEMES = ["light", "dark"] as const;
const TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

for (const colorScheme of SCHEMES) {
  for (const [width, height] of WIDTHS) {
    for (const [name, path] of PAGES) {
      test(`${name} at ${width} px, ${colorScheme}, has no serious or critical violations`, async ({ page, request }) => {
        await page.emulateMedia({ colorScheme });
        await page.setViewportSize({ width, height });
        await page.goto(path || (await placePath(request)));
        await page.waitForLoadState("load");
        await expect(page.locator("main")).toBeVisible();
        const { violations } = await new AxeBuilder({ page }).withTags(TAGS).analyze();
        const serious = violations
          .filter((v) => v.impact === "serious" || v.impact === "critical")
          .map((v) => ({ id: v.id, impact: v.impact, help: v.help, targets: v.nodes.map((n) => n.target.join(" ")) }));
        expect(serious).toEqual([]);
      });
    }
  }
}
