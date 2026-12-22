import { expect, type Page, test } from "@playwright/test";

import {
  AWKWARD_NAME,
  AWKWARD_PATH,
  AWKWARD_PATH_NFD,
  CENTER,
  LONG_QUERY,
  TWO_PAGE_QUERY,
  UNCOVERED_QUERY,
} from "./fixtures";

import { PLACE_MAP_ALT } from "../lib/site/map";
import { countedByRule } from "../lib/site/rate-limit.mjs";

import { BYPASS_HEADER, bypassedOrigins, bypassSiteOnly, deployedTarget, placePath } from "./deployed";

const target = deployedTarget();

test.beforeEach(async ({ context }) => {
  if (target) await bypassSiteOnly(context, target);
});

// Visible ones only: Next keeps the page you came from in the DOM, hidden, for going back.
const results = (page: Page) => page.locator("main ol > li[id^='result-']").filter({ visible: true });
// Inside #main only: the screen-reader announcer (outside it) repeats the same text for a moment.
const status = (page: Page, text: string | RegExp) =>
  page.locator("#main").getByText(text, { exact: false }).filter({ visible: true });
/** A pizza results page's status line: the seed has exactly 2 pages; a deployed site, its own count. */
const pizzaPage = (n: number) => (target ? new RegExp(`Page ${n} of \\d+ for “pizza”`) : `Page ${n} of 2 for “pizza”`);

test("the bypass secret goes only to the site", async ({ page }) => {
  test.skip(!target, "deployed runs only");
  // Every http(s) request the page makes. The map's tiles come from another host, so a results
  // page at desktop width makes both kinds. A header the browser adds to every request shows in
  // allHeaders(); one a route adds doesn't, so bypassedOrigins records those; and a redirect
  // carries a routed request's headers along, even to another host.
  const sent: Promise<{ url: string; site: boolean; bypass: boolean; fromSite: boolean }>[] = [];
  page.on("request", (r) => {
    const url = new URL(r.url());
    if (url.protocol !== "https:" && url.protocol !== "http:") return;
    let fromSite = false;
    for (let prev = r.redirectedFrom(); prev; prev = prev.redirectedFrom()) {
      if (new URL(prev.url()).origin === target!.baseURL) fromSite = true;
    }
    const site = url.origin === target!.baseURL;
    sent.push(r.allHeaders().then((h) => ({ url: r.url(), site, bypass: BYPASS_HEADER in h, fromSite })));
  });
  bypassedOrigins.clear();
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`/search?q=${TWO_PAGE_QUERY}`);
  await expect(results(page).first()).toBeVisible();
  await page.getByRole("complementary", { name: "Map" }).locator(".maplibregl-canvas").waitFor({ timeout: 15_000 });
  await expect.poll(async () => (await Promise.all(sent)).filter((s) => !s.site).length).toBeGreaterThan(0);
  const seen = await Promise.all(sent);
  // The route added the header for the site, and for nothing else...
  expect([...bypassedOrigins]).toEqual([target!.baseURL]);
  // ...and no request to another host carried it, set by the browser or by a redirect.
  expect(seen.filter((s) => !s.site && (s.bypass || s.fromSite)).map((s) => s.url)).toEqual([]);
});

test("search → results → place", async ({ page }) => {
  await page.goto("/");
  await page.getByLabel("Describe the place you want").fill(TWO_PAGE_QUERY);
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/search\?q=pizza$/);
  await expect(status(page, pizzaPage(1))).toBeVisible();
  const first = results(page).first().getByRole("heading", { level: 2 }).getByRole("link");
  const name = (await first.textContent())!.trim();
  await first.click();
  await expect(page).toHaveURL(/\/place\//);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(name);
});

test("results say what they lack of the features asked for, and the place page how to fix it", async ({ page }) => {
  test.skip(!!deployedTarget(), "local only: needs the e2e seed's places");
  await page.goto("/search?q=harborlight+pizza+with+wifi+and+takeout"); // it lists takeout, not wifi
  const card = page.getByRole("article").filter({ hasText: "Harborlight Pizza" });
  await expect(card.getByRole("listitem").filter({ hasText: "Wifi not listed" })).toBeVisible();
  await expect(card.getByRole("listitem").filter({ hasText: "Takeout, as you asked" })).toBeVisible();
  await card.getByRole("link", { name: "Harborlight Pizza", exact: true }).click();
  const section = page.getByRole("region", { name: "Good to know" });
  await expect(section.getByText(/^Not listed: .*wifi/)).toBeVisible();
  const fix = section.getByRole("link", { name: /^Fix this listing/ });
  await expect(fix).toHaveAttribute("href", /^https:\/\/www\.openstreetmap\.org\/note\/new\?lat=42\.\d+&lon=-71\.\d+#map=19\//);
});

test("pagination to page 2", async ({ page }) => {
  await page.goto(`/search?q=${TWO_PAGE_QUERY}`);
  await page.getByRole("link", { name: "Next page" }).click();
  await expect(page).toHaveURL(/page=2/);
  await expect(status(page, pizzaPage(2))).toBeVisible();
  await expect(page.locator("main ol[start='21']")).toBeVisible();
  await expect(results(page).first()).toHaveAttribute("id", "result-21");
});

test("the site has an icon, so browsers don't ask for a missing /favicon.ico", async ({ page }) => {
  await page.goto("/");
  const href = await page.locator('link[rel="icon"]').first().getAttribute("href", { timeout: 5_000 });
  expect(href).toBeTruthy();
  // Browsers fetch the icon on every page, so it lives where the rate limit doesn't count it.
  expect(countedByRule(new URL(href!, page.url()).pathname)).toBe(false);
  // Fetched from the page, so a deployed run carries the bypass to the site only.
  const [status, type] = await page.evaluate(async (h) => {
    const res = await fetch(h);
    return [res.status, res.headers.get("content-type") ?? ""] as const;
  }, href!);
  expect(status).toBe(200);
  expect(type).toContain("image/svg+xml");
});

test("uncovered city message", async ({ page }) => {
  await page.goto(`/search?q=${encodeURIComponent(UNCOVERED_QUERY)}`);
  await expect(page.getByRole("heading", { name: "Not covered yet" })).toBeVisible();
  await expect(results(page)).toHaveCount(0);
});

test.describe("without JavaScript", () => {
  test.use({ javaScriptEnabled: false });

  test("JavaScript-disabled search works", async ({ page }) => {
    // Phone width, where the map's "Show map" button would show if it were rendered.
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto("/");
    await page.getByLabel("Describe the place you want").fill(TWO_PAGE_QUERY);
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/\/search\?q=pizza$/);
    await expect(results(page)).toHaveCount(20);
    // Location, votes and the map need JavaScript, so none of their controls show.
    await expect(page.getByRole("button", { name: "Use my location" })).toHaveCount(0);
    // Nor does the space kept for them while scripts load: no gap above the results.
    const heights = await page
      .getByText(/Your location is used for this search only/)
      .evaluateAll((els) => els.map((el) => el.getBoundingClientRect().height));
    expect(heights.every((h) => h === 0)).toBe(true);
    await expect(page.getByRole("button", { name: "Good match" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: /map/i })).toHaveCount(0);
    await page.getByRole("link", { name: "Next page" }).click();
    await expect(page).toHaveURL(/page=2/);
    await expect(results(page).first()).toHaveAttribute("id", "result-21");
  });

  test("JavaScript-disabled place page works, with no empty map", async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto(`/search?q=${TWO_PAGE_QUERY}`);
    // No map without scripts: no empty "Map" landmark on the results either.
    await expect(page.getByRole("complementary", { name: "Map" })).toHaveCount(0);
    const link = results(page).first().getByRole("heading", { level: 2 }).getByRole("link");
    const name = (await link.textContent())!.trim();
    await link.click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(name);
    await expect(page.getByRole("link", { name: "Open this spot on OpenStreetMap" })).toBeVisible();
    await expect(page.getByRole("region", { name: /^Map of / })).toHaveCount(0);
    // The map's box stays in the HTML so the page doesn't shift when scripts run; without
    // them it is hidden.
    await expect(page.getByRole("complementary", { name: "Map" }).locator(":scope > div").first()).toBeHidden();
  });
});

test("location denied keeps city results", async ({ page }) => {
  await page.goto(`/search?q=${TWO_PAGE_QUERY}`);
  await expect(results(page)).toHaveCount(20);
  await page.getByRole("button", { name: "Use my location" }).click();
  await expect(page.getByText("Location is off, so these results are for the whole city.")).toBeVisible();
  await expect(results(page)).toHaveCount(20);
});

test.describe("with location allowed", () => {
  test.use({ permissions: ["geolocation"], geolocation: CENTER });

  test("location allowed posts without lat in the URL", async ({ page }) => {
    const urls: string[] = [];
    const bodies: string[] = [];
    page.on("request", (r) => {
      urls.push(r.url());
      if (r.method() === "POST" && r.url().includes("/api/v1/search")) bodies.push(r.postData() ?? "");
    });
    await page.goto(`/search?q=${TWO_PAGE_QUERY}`);
    await page.getByRole("button", { name: "Use my location" }).click();
    await expect(page.getByText("These results now use your location.")).toBeVisible();
    expect(bodies).toHaveLength(1);
    expect(JSON.parse(bodies[0])).toMatchObject({ lat: CENTER.latitude, lon: CENTER.longitude });
    for (const url of [...urls, page.url()]) {
      expect(url).not.toMatch(/[?&](lat|lon)=/);
      expect(url).not.toContain("42.358");
    }
    expect(await page.evaluate(() => JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }) + document.cookie)).not.toContain("42.358");
  });
});

test("tile failure shows map unavailable", async ({ page }) => {
  await page.route("https://tiles.openfreemap.org/**", (route) => route.fulfill({ status: 503, body: "" }));
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`/search?q=${TWO_PAGE_QUERY}`);
  await expect(page.getByText("Map unavailable. The same places are in the list.")).toBeVisible();
  await expect(results(page)).toHaveCount(20);
});

test("a place's map failure points to its OpenStreetMap link, not to a list", async ({ page, request }) => {
  await page.route("https://tiles.openfreemap.org/**", (route) => route.fulfill({ status: 503, body: "" }));
  await page.goto(await placePath(request));
  await expect(page.getByText(`Map unavailable. ${PLACE_MAP_ALT}`)).toBeVisible();
  await expect(page.getByText("The same places are in the list.")).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Open this spot on OpenStreetMap" })).toBeVisible();
});

test("no sideways scroll at 375 px", async ({ page, request }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  for (const path of [
    "/",
    `/search?q=${encodeURIComponent(LONG_QUERY)}`,
    `/search?q=${TWO_PAGE_QUERY}`,
    `/search?q=${TWO_PAGE_QUERY}&has=takeout%2Cdelivery`,
    await placePath(request),
    "/how-it-works",
    "/about",
    "/nowhere",
  ]) {
    await page.goto(path);
    const [scroll, client] = await page.evaluate(() => [
      document.documentElement.scrollWidth,
      document.documentElement.clientWidth,
    ]);
    expect(scroll, path).toBeLessThanOrEqual(client);
  }
});

test("awkward key opens", async ({ page }) => {
  test.skip(!!target, "test data only");
  await page.goto("/search?q=almond+croissant+bakery");
  await page.getByRole("link", { name: AWKWARD_NAME }).first().click();
  await expect(page).toHaveURL(new RegExp(`${AWKWARD_PATH.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`));
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(AWKWARD_NAME);
  await expect(page.getByRole("article").getByText("croissants, almond cake and espresso")).toBeVisible();
  // The same key with decomposed accents resolves too.
  await page.goto(AWKWARD_PATH_NFD);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(AWKWARD_NAME);
});
