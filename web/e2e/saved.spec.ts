import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";

import { deployedTarget } from "./deployed";
import { stubMapStyle } from "./map-stub";

// Saved places and shared lists from a visitor's side (decisions F.26 and F.27), local only.

test.skip(!!deployedTarget(), "local only: needs the e2e seed's places");

test.beforeEach(async ({ page }) => {
  await stubMapStyle(page);
});

const SEARCH = "/search?q=harborlight+pizza";
const NAME = "Harborlight Pizza"; // overture:e2e-01 in tests/fixtures/e2e_seed.json
const OTHER = "Brick Oven Thirteen"; // overture:e2e-02

const list = (page: Page, name: "Want to try" | "Been") =>
  page.getByRole("region", { name: new RegExp(`^${name} \\(`) });
const save = (page: Page, place: string, name: "Want to try" | "Been") =>
  page.getByRole("button", { name: `${name}: ${place}`, exact: true });

/** Saves both places in Want to try, the first one last, so it is on top. */
async function saveTwo(page: Page) {
  await page.goto("/place/overture:e2e-02");
  await save(page, OTHER, "Want to try").click();
  await page.goto(SEARCH);
  await save(page, NAME, "Want to try").click();
  await expect(save(page, NAME, "Want to try")).toHaveAttribute("aria-pressed", "true");
}

test("a visitor saves places, moves one, undoes it, and finds them again later", async ({ page }) => {
  await saveTwo(page);
  await page.getByRole("link", { name: "Saved", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Want to try (2)" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Been (0)" })).toBeVisible();
  await expect(list(page, "Want to try").getByRole("heading", { level: 3 })).toHaveText([NAME, OTHER]);

  // By keyboard: moving a place gives focus to Undo, and Undo gives it back to the place.
  await list(page, "Want to try").getByRole("button", { name: `Been: ${NAME}` }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: "Been (1)" })).toBeVisible();
  await expect(list(page, "Want to try").getByText(`${NAME} moved to Been.`)).toBeVisible();
  const undo = page.getByRole("button", { name: `Undo: ${NAME} moved to Been` });
  await expect(undo).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: "Want to try (2)" })).toBeVisible();
  await expect(list(page, "Want to try").getByRole("link", { name: NAME, exact: true })).toBeFocused();
  await expect(list(page, "Want to try").getByRole("heading", { level: 3 })).toHaveText([NAME, OTHER]);

  await list(page, "Want to try").getByRole("button", { name: `Want to try: ${OTHER}` }).click();
  await expect(list(page, "Want to try").getByText(`${OTHER} was removed.`)).toBeVisible();
  await page.reload();
  await expect(page.getByRole("heading", { name: "Want to try (1)" })).toBeVisible();
  await expect(page.getByText(`${OTHER} was removed.`)).toHaveCount(0);
});

test("opening the saved lists tells the site nothing about them", async ({ page }) => {
  await saveTwo(page);
  await page.goto("about:blank"); // so the results page's own requests (its map's worker) are over
  const seen: string[] = [];
  page.on("request", (r) => {
    const url = new URL(r.url());
    if (!url.pathname.startsWith("/_next/static/")) seen.push(`${r.method()} ${url.pathname}${url.search}`);
  });
  await page.goto("/saved");
  await expect(page.getByRole("heading", { name: "Want to try (2)" })).toBeVisible();
  await page.waitForLoadState("networkidle");
  expect(seen).toEqual(["GET /saved"]);
});

test("a change in one tab shows in another, and neither loses the other's", async ({ page, context }) => {
  await page.goto("/saved");
  await expect(page.getByText("You haven't saved any places yet.")).toBeVisible();
  const second = await context.newPage();
  await stubMapStyle(second);
  await second.goto("/place/overture:e2e-01");
  await save(second, NAME, "Been").click();
  await expect(page.getByRole("heading", { name: "Been (1)" })).toBeVisible();
  await second.goto("/place/overture:e2e-02");
  await save(second, OTHER, "Want to try").click();
  await list(page, "Been").getByRole("button", { name: `Been: ${NAME}` }).click();
  await expect(page.getByRole("heading", { name: "Want to try (1)" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Been (0)" })).toBeVisible();
});

test("a list shared as a link opens for a friend, who can add it all", async ({ page, browser, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  // Chrome on a Mac has a share sheet a test can't close; without one the link is copied.
  await page.addInitScript(() => Object.defineProperty(navigator, "share", { value: undefined }));
  await saveTwo(page);
  await page.goto("/saved");
  await page.getByRole("button", { name: "Share this list: Want to try" }).click();
  await expect(page.getByText("Link copied. Anyone who has it can see these 2 places.")).toBeVisible();
  const link = await page.evaluate(() => navigator.clipboard.readText());
  expect(new URL(link).pathname + new URL(link).search).toBe("/list");

  const friend = await browser.newContext({ baseURL: test.info().project.use.baseURL });
  const theirs = await friend.newPage();
  const seen: string[] = [];
  theirs.on("request", (r) => seen.push(r.url()));
  await theirs.goto(link);
  await expect(theirs.getByRole("heading", { name: "2 places to try" })).toBeVisible();
  await expect(theirs.getByRole("heading", { level: 3 })).toHaveText([NAME, OTHER]);
  expect(seen.filter((u) => /e2e-0/.test(u))).toEqual([]); // the list is in no URL sent

  await save(theirs, OTHER, "Been").click();
  await theirs.getByRole("button", { name: "Add all to Want to try" }).click();
  await expect(theirs.getByText("Added 1 place.")).toBeVisible();
  await expect(save(theirs, OTHER, "Been")).toHaveAttribute("aria-pressed", "true"); // left where it was
  await friend.close();
});

const LINK = "/list#want=overture%3Ae2e-01&overture%3Ae2e-02";

test("the skip link leaves a shared list on the page, and in the address", async ({ page }) => {
  await page.goto(LINK);
  await expect(page.getByRole("heading", { name: "2 places to try" })).toBeVisible();
  await page.getByRole("link", { name: "Skip to results and content" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.locator("main")).toBeFocused();
  await expect(page.getByRole("heading", { name: "2 places to try" })).toBeVisible();
  await expect(page).toHaveURL(/\/list#want=overture%3Ae2e-01&overture%3Ae2e-02$/);
  await page.reload();
  await expect(page.getByRole("heading", { name: "2 places to try" })).toBeVisible();
});

test("a shared list that can't be read is read out, tried again by keyboard, and asked for once", async ({ page }) => {
  let asked = 0;
  await page.route("**/api/v1/places", (route) => (++asked === 1 ? route.abort() : route.fallback()));
  await page.goto(LINK);
  const spoken = page.locator("[data-announcer]");
  await expect(spoken).toHaveText(/Couldn't reach bostonbites/);
  await page.getByRole("button", { name: "Try again" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: "2 places to try" })).toBeFocused();
  await expect(spoken).toHaveText("2 places to try");
  // Back from a place shows the list it had, without asking again.
  await page.getByRole("link", { name: NAME, exact: true }).click();
  await expect(page).toHaveURL(/\/place\//);
  await page.goBack();
  await expect(page.getByRole("heading", { name: "2 places to try" })).toBeVisible();
  await page.waitForTimeout(500);
  expect(asked).toBe(2);
});

test("a broken link and a broken store say so instead of breaking the page", async ({ page }) => {
  await page.goto("/list#want=%E0%A4%A");
  await expect(page.locator("#main").getByText("This link has no places in it.")).toBeVisible();
  await page.goto("/list");
  await expect(page.locator("#main").getByText("This link has no places in it.")).toBeVisible();
  await page.evaluate(() => localStorage.setItem("bostonbites-saved", '{"v":1,"places":[{"key":7},null]}'));
  await page.goto("/saved");
  await expect(page.getByText("You haven't saved any places yet.")).toBeVisible();
  const odd = { key: "osm:node/1", name: "Odd", categories: ["constructor"], address: null, list: "want", at: 1 };
  const half = { ...odd, key: "osm:node/\ud800" };
  await page.evaluate((v) => localStorage.setItem("bostonbites-saved", v), JSON.stringify({ v: 1, places: [odd, half] }));
  await page.reload();
  await expect(page.getByRole("heading", { name: "Want to try (1)" })).toBeVisible();
});

for (const colorScheme of ["light", "dark"] as const) {
  test(`filled lists and an open shared list have no serious axe violations, ${colorScheme}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme });
    await page.setViewportSize({ width: 375, height: 812 });
    const check = async () => {
      const { violations } = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
        .analyze();
      expect(violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => v.id)).toEqual([]);
    };
    await saveTwo(page);
    await check(); // a pressed button on a tinted card
    await page.goto("/saved");
    await list(page, "Want to try").getByRole("button", { name: `Been: ${NAME}` }).click();
    await expect(page.getByText(`${NAME} moved to Been.`)).toBeVisible();
    await check();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.goto("/list#been=overture%3Ae2e-01&overture%3Ae2e-02&overture%3Agone");
    await expect(page.getByRole("heading", { name: "2 places they've been to" })).toBeVisible();
    await expect(page.getByText("1 more place in this list isn't on bostonbites any more.")).toBeVisible();
    await check();
  });
}
