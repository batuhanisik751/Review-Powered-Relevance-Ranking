import { expect, type Page, test } from "@playwright/test";

import { countedByRule } from "../lib/site/rate-limit.mjs";

import { deployedTarget } from "./deployed";
import { CENTER } from "./fixtures";
import { stubMapStyle } from "./map-stub";

// The filters by feature (decision F.30; open now is in hours.spec.ts), on the e2e seed: a search for pizza ranks all 25 places
// in the city, of which 9 list takeout, 4 delivery and 2 both.

test.skip(!!deployedTarget(), "local only: needs the e2e seed's places");
test.beforeEach(async ({ page }) => stubMapStyle(page));

// Visible ones only: Next keeps the page you came from in the DOM, hidden, for going back.
const results = (page: Page) => page.locator("main ol > li[id^='result-']").filter({ visible: true });
const filters = (page: Page) => page.getByRole("group", { name: "Filters" });
const link = (page: Page, name: string) => filters(page).getByRole("link", { name, exact: true });
const searchFor = async (page: Page, words: string) => {
  await page.getByLabel("Describe the place you want").fill(words);
  await page.keyboard.press("Enter");
};

test("filters go on and off, add up, and stay on for the next search", async ({ page }) => {
  await page.goto("/search?q=pizza");
  await expect(filters(page).getByRole("link")).toHaveCount(9);
  await link(page, "Takeout").click();
  await expect(page).toHaveURL(/\/search\?q=pizza&has=takeout$/);
  await expect(results(page)).toHaveCount(9);
  await expect(results(page).filter({ hasText: "Takeout, as you asked" })).toHaveCount(9);
  await expect(page.locator("[data-announcer]")).toHaveText("Page 1 of 1 for “pizza”, only places listed with takeout");

  await link(page, "Delivery").click();
  await expect(page).toHaveURL(/has=delivery%2Ctakeout$/);
  await expect(results(page)).toHaveCount(2);
  await link(page, "Takeout, on").click();
  await expect(page).toHaveURL(/has=delivery$/);
  await expect(results(page)).toHaveCount(4);

  await searchFor(page, "noodles");
  await expect(page).toHaveURL(/\/search\?q=noodles&has=delivery$/);
  await expect(link(page, "Delivery, on")).toBeVisible();
  await link(page, "Delivery, on").click();
  await expect(page).toHaveURL(/\/search\?q=noodles$/);
  await searchFor(page, "sushi");
  await expect(page).toHaveURL(/\/search\?q=sushi$/);

  // Back, one step at a time, to the filtered search as it was, its words in the box.
  await page.goBack();
  await expect(page).toHaveURL(/\/search\?q=noodles$/);
  await expect(page.getByLabel("Describe the place you want")).toHaveValue("noodles");
  await page.goBack();
  await expect(page).toHaveURL(/\/search\?q=noodles&has=delivery$/);
  await expect(results(page)).toHaveCount(4);
  await searchFor(page, "pizza");
  await expect(page).toHaveURL(/\/search\?q=pizza&has=delivery$/);
});

test("filters that leave nothing say so, and can be taken off", async ({ page }) => {
  await page.goto("/search?q=pizza&has=delivery,wifi");
  await expect(page.getByRole("heading", { name: "No matches" })).toBeVisible();
  const said = "Nothing listed with delivery and wifi matched. Take off a filter, or try other words.";
  await expect(page.locator("#main section").getByText(said)).toBeVisible();
  await filters(page).getByRole("link", { name: "Clear filters" }).click();
  await expect(page).toHaveURL(/\/search\?q=pizza$/);
  await expect(results(page)).toHaveCount(20);
});

test("a filter that doesn't exist gives a message, not an error page", async ({ page }) => {
  await page.goto("/search?q=pizza&has=parking");
  await expect(page.locator("#main section").getByText(/^unknown feature "parking"/)).toBeVisible();
});

test("a tap is one request, keeps the page where it is, and the keyboard starts over at the top", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 700 });
  await page.goto("/search?q=pizza");
  const takeout = link(page, "Takeout");
  await takeout.scrollIntoViewIfNeeded();
  await page.evaluate(() => window.scrollTo(0, 150));
  const counted: string[] = [];
  page.on("request", (r) => {
    const url = new URL(r.url());
    if (url.origin === new URL(page.url()).origin && countedByRule(url.pathname)) counted.push(url.href);
  });
  await takeout.click();
  await expect(results(page)).toHaveCount(9);
  expect(await page.evaluate(() => window.scrollY)).toBe(150);
  expect(await page.evaluate(() => document.activeElement?.id)).toBe("main");
  expect(counted).toHaveLength(1);
});

test.describe("without JavaScript", () => {
  test.use({ javaScriptEnabled: false });

  test("filters work and stay on for the next search", async ({ page }) => {
    await page.goto("/search?q=pizza");
    await link(page, "Takeout").click();
    await expect(results(page)).toHaveCount(9);
    await searchFor(page, "noodles");
    await expect(page).toHaveURL(/\/search\?q=noodles&has=takeout$/);
    await expect(results(page)).toHaveCount(9);
  });
});

test.describe("from the visitor's location", () => {
  test.use({ permissions: ["geolocation"], geolocation: CENTER });

  test("filters search again from the same position, which stays out of every address", async ({ page }) => {
    const bodies: Record<string, unknown>[] = [];
    const urls: string[] = [];
    page.on("request", (r) => {
      urls.push(r.url());
      if (r.method() === "POST") bodies.push(r.postDataJSON());
    });
    await page.goto("/search?q=pizza&has=takeout");
    await page.getByRole("button", { name: "Use my location" }).click();
    const says = (text: string) => expect(page.getByRole("status").filter({ hasText: text })).toHaveCount(1);
    await says("These results now use your location, only places listed with takeout.");
    await expect(results(page)).toHaveCount(9);
    await expect(filters(page).getByRole("link")).toHaveCount(0);

    const button = (name: string) => filters(page).getByRole("button", { name, exact: true });
    await expect(button("Takeout")).toHaveAttribute("aria-pressed", "true");
    await button("Delivery").click();
    await expect(results(page)).toHaveCount(2);
    await expect(results(page).first()).toContainText(/ (km|m|mi|ft)\b/);
    await expect(button("Delivery")).toBeFocused(); // the keyboard stays where it was
    await button("Wifi").click();
    await says("Nothing listed with delivery, takeout, and wifi matched. Take off a filter, or try other words.");
    await expect(page.getByRole("heading", { name: "No matches" })).toBeVisible();
    await button("Clear filters").click();
    await expect(results(page)).toHaveCount(20);
    await expect(filters(page)).toBeFocused(); // the button is gone, the keyboard isn't lost

    expect(bodies.map((b) => b.has)).toEqual([["takeout"], ["delivery", "takeout"], ["delivery", "takeout", "wifi"], undefined]);
    for (const b of bodies) expect(b).toMatchObject({ q: "pizza", lat: CENTER.latitude, lon: CENTER.longitude });
    for (const url of [...urls, page.url()]) expect(url).not.toMatch(/[?&](lat|lon)=|42\.358/);

    // A new search from the box keeps the filters shown, not those in the address, and shows its
    // own results: Next keeps the page's state from one search to the next.
    await button("Wifi").click();
    await expect(results(page)).toHaveCount(2);
    await searchFor(page, "coffee");
    await expect(page).toHaveURL(/\/search\?q=coffee&has=wifi$/);
    await expect(page.locator("#main").getByText(/^Page 1 of 1 for “coffee”/)).toBeVisible();
    await expect(page.getByText(/^These results now use your location/)).toHaveCount(0);
    await expect(link(page, "Wifi, on")).toBeVisible();
    await expect(results(page)).toHaveCount(2);
  });

  test("a late answer to a filter doesn't pass for the search after it", async ({ page }) => {
    await page.goto("/search?q=pizza");
    await page.getByRole("button", { name: "Use my location" }).click();
    await expect(page.getByText("These results now use your location.")).toBeVisible();
    // The filter's answer comes while the search after it is still under way.
    await page.route("**/api/v1/search", async (route) => {
      await new Promise((resolve) => setTimeout(resolve, route.request().postDataJSON().has ? 400 : 900));
      await route.continue();
    });
    const answered = Promise.all([1, 2].map((n) => page.waitForResponse((r) => r.request().method() === "POST" && !!r.request().postDataJSON().has === (n === 1))));
    await filters(page).getByRole("button", { name: "Wifi" }).click();
    await page.getByRole("button", { name: "Use my location" }).click();
    await answered;
    await expect(page.getByText("These results now use your location.")).toBeVisible();
    await expect(results(page)).toHaveCount(20);
    await expect(filters(page).getByRole("button", { name: "Wifi" })).toHaveAttribute("aria-pressed", "false");
  });

  test("when a filter's search fails, the results stay and the line says why", async ({ page }) => {
    await page.goto("/search?q=pizza");
    await page.getByRole("button", { name: "Use my location" }).click();
    await expect(page.getByText("These results now use your location.")).toBeVisible();
    await page.route("**/api/v1/search", (route) => route.abort());
    await filters(page).getByRole("button", { name: "Wifi" }).click();
    await expect(page.getByText("These results now use your location.")).toHaveCount(0);
    await expect(results(page)).toHaveCount(20);
    await expect(filters(page).getByRole("button", { name: "Wifi" })).toHaveAttribute("aria-pressed", "false");
  });
});
