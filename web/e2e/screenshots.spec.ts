import { test } from "@playwright/test";

import { AWKWARD_PATH, TWO_PAGE_QUERY, UNCOVERED_QUERY } from "./fixtures";

// Every page at desktop and phone widths, for the owner's review (Phase 7's "done when").
// Runs only with E2E_SCREENSHOTS=1 (npm run e2e:screenshots); files go to e2e/screenshots/,
// which git ignores. Two per page: the first screen as a visitor sees it, and the whole
// page (-full). Chrome resizes the window for a full-page capture and the map redraws
// mid-capture, so a map in a -full image can be drawn only in part; the first-screen
// image shows it as it is.
test.skip(!process.env.E2E_SCREENSHOTS, "screenshots only on request");

const PAGES = [
  ["home", "/"],
  ["results", `/search?q=${TWO_PAGE_QUERY}`],
  ["results-page-2", `/search?q=${TWO_PAGE_QUERY}&page=2`],
  ["results-filtered", `/search?q=${TWO_PAGE_QUERY}&has=takeout`],
  ["not-covered", `/search?q=${encodeURIComponent(UNCOVERED_QUERY)}`],
  ["place", AWKWARD_PATH],
  ["how-it-works", "/how-it-works"],
  ["about", "/about"],
  ["neighborhoods", "/neighborhoods"],
  ["neighborhood", "/neighborhoods/charlestown"],
  ["neighborhood-list", "/neighborhoods/charlestown/restaurants"],
  ["404", "/nowhere"],
] as const;

for (const [width, height] of [
  [1280, 800],
  [375, 812],
] as const) {
  for (const [name, path] of PAGES) {
    test(`${name} at ${width}`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await page.goto(path);
      // Map tiles: wait for the requests to finish, then a moment for the last ones to draw.
      await page.waitForLoadState("networkidle");
      await page.waitForTimeout(800);
      await page.screenshot({ path: `e2e/screenshots/${name}-${width}.png` });
      await page.screenshot({ path: `e2e/screenshots/${name}-${width}-full.png`, fullPage: true });
    });
  }
}
