import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

import { AWKWARD_PATH, TWO_PAGE_QUERY, UNCOVERED_QUERY } from "./fixtures";

// WCAG 2.2 AA (decision 7.1): zero serious or critical axe violations on every page, at
// desktop and phone widths.
const PAGES = [
  ["home", "/"],
  ["results", `/search?q=${TWO_PAGE_QUERY}`],
  ["not covered", `/search?q=${encodeURIComponent(UNCOVERED_QUERY)}`],
  ["place", AWKWARD_PATH],
  ["how it works", "/how-it-works"],
  ["about", "/about"],
  ["404", "/nowhere"],
] as const;
const WIDTHS = [
  [1280, 800],
  [375, 812],
] as const;
const TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

for (const [width, height] of WIDTHS) {
  for (const [name, path] of PAGES) {
    test(`${name} at ${width} px has no serious or critical violations`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await page.goto(path);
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
