import { expect, type Page, test } from "@playwright/test";

import { bypassSiteOnly, deployedTarget } from "./deployed";
import { stubMapStyle } from "./map-stub";

// The neighborhood pages (decision F.32). Charlestown has a place the travel guide describes in
// the e2e seed (Petite Étoile) and on the live site alike.

const target = deployedTarget();

test.beforeEach(async ({ context, page }) => {
  if (target) await bypassSiteOnly(context, target);
  await stubMapStyle(page); // no waiting on OpenFreeMap's servers (e2e/map-stub.ts)
});

// Next keeps the page left behind in the document, hidden.
const main = (page: Page) => page.locator("#main");
const title = (page: Page) => page.getByRole("heading", { level: 1 });

test("from the header to a neighborhood, a list of its places, a place, and back", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("navigation", { name: "Site" }).getByRole("link", { name: "Neighborhoods" }).click();
  await expect(title(page)).toHaveText("Neighborhoods and towns");
  await main(page).getByRole("link", { name: /^Charlestown \d+ places$/ }).click();
  await expect(title(page)).toHaveText("Charlestown");
  await main(page).getByRole("link", { name: /^Restaurants \d+ places$/ }).click();
  await expect(page).toHaveURL(/\/neighborhoods\/charlestown\/restaurants$/);
  await expect(title(page)).toHaveText("Restaurants in Charlestown");
  const place = page.getByRole("article").filter({ visible: true }).first().getByRole("heading", { level: 2 }).getByRole("link");
  const name = (await place.textContent())!;
  await place.click();
  await expect(title(page)).toHaveText(name);
  await main(page).getByText("Neighborhood:").getByRole("link", { name: "Charlestown" }).click();
  await expect(page).toHaveURL(/\/neighborhoods\/charlestown$/);
});

test("a neighborhood's search box searches in it", async ({ page }) => {
  await page.goto("/neighborhoods/charlestown");
  await page.getByLabel("Search Charlestown, in plain words").fill("croissants");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/search\?q=croissants\+in\+Charlestown$/);
  await expect(main(page).getByLabel("Describe the place you want").filter({ visible: true })).toHaveValue("croissants in Charlestown");
  // Back leads to the neighborhood, not to the address in between.
  await page.goBack();
  await expect(page).toHaveURL(/\/neighborhoods\/charlestown$/);
});

/** How many of the map's own pixels are this color: the numbered pins, elements on top of it in the
 *  same colors, are hidden first. */
async function pixelsOf(page: Page, cssColor: string): Promise<number> {
  const shot = await page.locator(".maplibregl-canvas").filter({ visible: true }).screenshot({ style: ".maplibregl-marker { visibility: hidden }" });
  return page.evaluate(
    async ([png, name]) => {
      const hex = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
      const want = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
      const img = await createImageBitmap(await (await fetch(`data:image/png;base64,${png}`)).blob());
      const ctx = new OffscreenCanvas(img.width, img.height).getContext("2d")!;
      ctx.drawImage(img, 0, 0);
      const { data } = ctx.getImageData(0, 0, img.width, img.height);
      let n = 0;
      for (let i = 0; i < data.length; i += 4) if (want.every((v, k) => Math.abs(data[i + k] - v) <= 6)) n++;
      return n;
    },
    [shot.toString("base64"), cssColor] as const,
  );
}

test("the map has the outline, a dot per place and the numbers, by day and at night", async ({ page }) => {
  test.skip(!!target, "local only: the site's content policy or the map's own colors may differ when deployed");
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("/neighborhoods/charlestown");
  const map = page.getByRole("region", { name: "Map of Charlestown" });
  await expect(map.locator(".map-pin")).toHaveText(["1"]);
  const drawn = async () => {
    await expect.poll(() => pixelsOf(page, "--bb-kind-restaurant"), { message: "dots" }).toBeGreaterThan(10);
    await expect.poll(() => pixelsOf(page, "--bb-accent"), { message: "outline" }).toBeGreaterThan(50);
  };
  await drawn();
  // The night style replaces the whole style, and the page's own layers with it.
  await page.getByRole("button", { name: "Night mode" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await drawn();
  await expect(map.locator(".map-pin")).toHaveText(["1"]);
});

test("a neighborhood's search sends every visitor on, whatever reads the page", async ({ request }) => {
  test.skip(!!target, "local only: the request fixture has no bypass header");
  const res = await request.get("/neighborhoods/charlestown/find?q=croissants", { maxRedirects: 0 });
  expect([res.status(), res.headers().location]).toEqual([307, "/search?q=croissants+in+Charlestown"]);
});

test("addresses that name no page are 404s", async ({ request }) => {
  test.skip(!!target, "local only: the request fixture has no bypass header");
  // No address differing from a real one only in case (lib/site/areas.test.ts has that): where file
  // names ignore case, as on a Mac, its saved 404 would answer for the real page too.
  for (const path of ["nowhere", "charlestown/tea", "charlestown/bars", "charlestown/restaurants/1", "charlestown/restaurants/2"]) {
    // Twice: made, and then from the cache.
    for (let i = 0; i < 2; i++) expect((await request.get(`/neighborhoods/${path}`)).status(), path).toBe(404);
  }
});

test("nothing is cut off or scrolls sideways on a narrow phone", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  for (const path of ["/", "/neighborhoods", "/neighborhoods/charlestown", "/neighborhoods/charlestown/travel-guide"]) {
    await page.goto(path);
    expect(await page.evaluate(() => document.documentElement.scrollWidth), path).toBeLessThanOrEqual(320);
  }
});

test.describe("without JavaScript", () => {
  test.use({ javaScriptEnabled: false });

  test("a neighborhood has its places and its search, and no empty map", async ({ page }) => {
    await page.goto("/neighborhoods/charlestown");
    await expect(page.getByRole("heading", { name: "Start here" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "On the map" })).toBeHidden();
    await page.getByLabel("Search Charlestown, in plain words").fill("croissants");
    await page.getByRole("button", { name: "Search" }).click();
    await expect(page).toHaveURL(/\/search\?q=croissants\+in\+Charlestown$/);
  });
});
