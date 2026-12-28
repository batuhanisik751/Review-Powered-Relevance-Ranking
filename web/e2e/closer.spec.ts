import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";

import { deployedTarget } from "./deployed";
import { CENTER } from "./fixtures";
import { stubMapStyle } from "./map-stub";

// "What matters to you" on the results page (decision F.39) and "More like this" on a place's page
// (F.40), on the e2e seed: five pizza places in a row along one street, 600 m apart.

test.skip(!!deployedTarget(), "local only: needs the e2e seed's places");
test.beforeEach(async ({ page }) => stubMapStyle(page));

const EAST_END = { latitude: 42.347834, longitude: -71.04283 }; // at Pie Theory Kitchen
const slider = (page: Page) => page.getByRole("slider", { name: "What matters to you" });
const results = (page: Page) => page.locator("main ol > li[id^='result-']").filter({ visible: true });
const names = (page: Page) => results(page).getByRole("heading", { level: 2 }).allTextContents();
const said = (page: Page, text: string | RegExp) => expect(page.getByRole("status").filter({ hasText: text })).toBeVisible();

/** The body of every search the page asks for, as they are sent. */
function searches(page: Page): Record<string, unknown>[] {
  const bodies: Record<string, unknown>[] = [];
  page.on("request", (r) => {
    if (r.method() === "POST" && r.url().endsWith("/api/v1/search")) bodies.push(r.postDataJSON());
  });
  return bodies;
}

test.describe("the slider, from the visitor's location", () => {
  test.use({ permissions: ["geolocation"], geolocation: EAST_END });

  test("moving it finds the location and puts nearby places first; back at Best match, the usual order", async ({ page }) => {
    const bodies = searches(page);
    await page.goto("/search?q=pizza");
    await expect(slider(page)).toHaveAttribute("aria-valuetext", "Best match");
    await slider(page).press("End");
    await expect(slider(page)).toHaveAttribute("aria-valuetext", "Closest");
    await said(page, "These results now use your location, nearby places first.");
    expect((await names(page))[0]).toBe("Pie Theory Kitchen");
    await slider(page).press("ArrowLeft");
    await said(page, "These results now use your location, nearby places count more.");
    await slider(page).press("Home");
    await said(page, /^These results now use your location\.$/);
    expect(bodies.map((b) => b.prefer)).toEqual(["closest", "balanced", undefined]);
    expect(page.url()).toMatch(/\/search\?q=pizza$/); // the location and the setting stay out of the address
  });

  test("a quick move across the stops is one search", async ({ page }) => {
    const bodies = searches(page);
    await page.goto("/search?q=pizza");
    for (const key of ["End", "Home", "ArrowRight", "ArrowRight"]) await slider(page).press(key);
    await said(page, /nearby places first/);
    expect(bodies.map((b) => b.prefer)).toEqual(["closest"]);
  });

  test("filters keep it, and a new search starts over", async ({ page }) => {
    const bodies = searches(page);
    await page.goto("/search?q=pizza");
    await slider(page).press("End");
    await said(page, /nearby places first/);
    await page.getByRole("group", { name: "Filters" }).getByRole("button", { name: "Takeout", exact: true }).click();
    await said(page, /^These results now use your location, nearby places first, only places listed with takeout\.$/);
    expect(bodies.map((b) => [b.prefer, b.has])).toEqual([["closest", undefined], ["closest", ["takeout"]]]);
    await page.getByRole("searchbox").fill("noodles");
    await page.getByRole("button", { name: "Search", exact: true }).click();
    await expect(page).toHaveURL(/q=noodles/);
    await expect(slider(page)).toHaveValue("0");
  });

  test("a search that fails puts it back, keeps the results and says why", async ({ page }) => {
    await page.goto("/search?q=pizza");
    await slider(page).press("End");
    await said(page, /nearby places first/);
    const before = await names(page);
    let asked = 0;
    await page.route("**/api/v1/search", (route) => (asked++, route.abort()));
    await slider(page).press("ArrowLeft");
    await said(page, /Couldn't reach bostonbites/);
    await expect(slider(page)).toHaveAttribute("aria-valuetext", "Closest");
    expect(await names(page)).toEqual(before);
    await page.waitForTimeout(1000); // longer than the slider rests before it searches
    expect(asked).toBe(1);
  });

  test("a search that another one replaced doesn't move it when it fails", async ({ page }) => {
    await page.goto("/search?q=pizza");
    await page.getByRole("button", { name: "Use my location" }).click();
    await said(page, /^These results now use your location\.$/);
    let fail = () => {};
    const held = new Promise<void>((resolve) => (fail = resolve));
    let asked = 0;
    await page.route("**/api/v1/search", async (route) => {
      if (++asked > 1) return route.fallback();
      await held;
      await route.abort();
    });
    await slider(page).press("End");
    await expect.poll(() => asked).toBe(1);
    await page.getByRole("button", { name: "Use my location" }).click(); // takes over, at Closest too
    await said(page, /nearby places first/);
    fail();
    await page.waitForTimeout(1000);
    await expect(slider(page)).toHaveAttribute("aria-valuetext", "Closest");
    await said(page, /nearby places first/);
    expect(asked).toBe(2);
  });

  test("isn't there when the search names an area", async ({ page }) => {
    await page.goto("/search?q=pizza+in+chinatown");
    await expect(page.getByRole("button", { name: "Use my location" })).toBeVisible();
    await expect(slider(page)).toHaveCount(0);
  });

  for (const colorScheme of ["light", "dark"] as const) {
    test(`has no serious or critical violations once moved, ${colorScheme}, on a phone`, async ({ page }) => {
      await page.emulateMedia({ colorScheme });
      await page.setViewportSize({ width: 375, height: 812 });
      await page.goto("/search?q=pizza");
      await slider(page).press("End");
      await said(page, /nearby places first/);
      const { violations } = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
        .analyze();
      expect(violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => v.id)).toEqual([]);
    });
  }
});

test.describe("the slider, from outside the area search covers", () => {
  test.use({ permissions: ["geolocation"], geolocation: { latitude: 40.7128, longitude: -74.006 } });

  test("goes back to Best match and says why", async ({ page }) => {
    const bodies = searches(page);
    await page.goto("/search?q=pizza");
    await slider(page).press("End");
    await said(page, "These results now use your location, which is far from every place here.");
    await expect(slider(page)).toHaveAttribute("aria-valuetext", "Best match");
    await expect(page.getByText("Your location is outside the area search covers, so no place is close to you.")).toBeVisible();
    await slider(page).press("End");
    await page.waitForTimeout(1000);
    expect(bodies).toHaveLength(1);
  });
});

test("without the location the slider goes back, and the results stay", async ({ page, context }) => {
  await context.clearPermissions(); // headless browsers refuse what isn't granted
  const bodies = searches(page);
  await page.goto("/search?q=pizza");
  const before = await names(page);
  await slider(page).press("End");
  await said(page, /^Location is off/);
  await expect(slider(page)).toHaveAttribute("aria-valuetext", "Best match");
  expect(await names(page)).toEqual(before);
  expect(bodies).toEqual([]);
});

test.describe("more results", () => {
  test.use({ permissions: ["geolocation"], geolocation: CENTER });

  test("keep the setting", async ({ page }) => {
    const bodies = searches(page);
    await page.goto("/search?q=restaurant");
    await slider(page).press("ArrowRight");
    await said(page, /nearby places count more/);
    const more = page.getByRole("button", { name: "More results" });
    test.skip((await more.count()) === 0, "all on one page");
    await more.click();
    await expect.poll(() => bodies.map((b) => [b.prefer, b.offset])).toEqual([["balanced", undefined], ["balanced", 20]]);
  });
});

test.describe("without JavaScript", () => {
  test.use({ javaScriptEnabled: false });

  test("there is no slider, and more like this still shows", async ({ page }) => {
    await page.goto("/search?q=pizza");
    await expect(results(page)).toHaveCount(20);
    await expect(slider(page)).toHaveCount(0);
    await page.goto("/place/overture:e2e-01");
    await expect(page.getByRole("region", { name: "More like this" }).getByRole("listitem")).toHaveCount(4);
  });
});

test("more like this lists places of the same kind, and each name opens its page", async ({ page }) => {
  await page.goto("/place/overture:e2e-01"); // Harborlight Pizza
  const similar = page.getByRole("region", { name: "More like this" });
  const found = await similar.getByRole("heading", { level: 3 }).allTextContents();
  expect([...found].sort()).toEqual(["Brick Oven Thirteen", "Corner Crust", "Pie Theory Kitchen", "Slice Lane Pizzeria"]);
  await expect(similar.getByText("600 m from here")).toHaveCount(1); // Brick Oven Thirteen, next door
  await similar.getByRole("link", { name: "Brick Oven Thirteen", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Brick Oven Thirteen" })).toBeVisible();
});

test("a place alone in its kind has no such section", async ({ page }) => {
  await page.goto("/place/overture:e2e-22"); // Cold Spoon Creamery
  await expect(page.getByRole("heading", { level: 1, name: "Cold Spoon Creamery" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "More like this" })).toHaveCount(0);
});
