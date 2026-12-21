import { expect, type Page, test } from "@playwright/test";

import { bypassSiteOnly, deployedTarget } from "./deployed";
import { stubMapStyle } from "./map-stub";
import { TWO_PAGE_QUERY } from "./fixtures";

const target = deployedTarget();

test.beforeEach(async ({ context, page }) => {
  if (target) await bypassSiteOnly(context, target);
  await stubMapStyle(page); // no waiting on OpenFreeMap's servers (e2e/map-stub.ts)
});

/** What has focus: its tag, role, accessible text and where it sits. */
async function focused(page: Page) {
  return page.evaluate(() => {
    const el = document.activeElement as HTMLElement | null;
    if (!el) return null;
    return {
      tag: el.tagName.toLowerCase(),
      id: el.id,
      name: el.getAttribute("name"),
      text: (el.getAttribute("aria-label") ?? el.textContent ?? "").trim().slice(0, 80),
      href: el.getAttribute("href"),
      inMain: !!el.closest("main"),
      inMap: !!el.closest(".maplibregl-map"),
      inFooter: !!el.closest("footer"),
      resultLink: !!el.closest("li[id^='result-']") && el.tagName === "A" && !!el.closest("h2"),
    };
  });
}

type Focused = NonNullable<Awaited<ReturnType<typeof focused>>>;

const describe = (path: Focused[]) =>
  path.map((f) => `${f.tag}${f.inMap ? "[map]" : ""}${f.text ? `"${f.text.slice(0, 24)}"` : ""}`).join(" → ");

/**
 * Presses Tab until `done` holds and returns what got focus at each press, failing if
 * focus ever stays put or it takes over `max` presses.
 */
async function tabUntil(page: Page, done: (f: Focused) => boolean, max = 60): Promise<Focused[]> {
  const seen: Focused[] = [];
  for (let i = 0; i < max; i++) {
    // The element itself, since two buttons side by side can have the same markup but for a word.
    const before = await page.evaluateHandle(() => document.activeElement);
    await page.keyboard.press("Tab");
    const f = await focused(page);
    expect(f, "something has focus").not.toBeNull();
    const stuck = await page.evaluate((el) => document.activeElement === el, before);
    expect(stuck, `Tab moved focus (after: ${describe(seen)})`).toBe(false);
    seen.push(f!);
    if (done(f!)) return seen;
  }
  throw new Error(`never reached the target in ${max} Tabs: ${describe(seen)}`);
}

test("the main flow works with the keyboard alone", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/");

  // 1. The first Tab reaches the skip link; Enter moves focus to the main content.
  await page.keyboard.press("Tab");
  expect(await focused(page)).toMatchObject({ tag: "a", href: "#main", text: "Skip to results and content" });
  await page.keyboard.press("Enter");
  expect(await focused(page)).toMatchObject({ tag: "main", id: "main" });

  // 2. The next Tab is the search field. Type and press Enter.
  await page.keyboard.press("Tab");
  expect(await focused(page)).toMatchObject({ tag: "input", name: "q" });
  await page.keyboard.type(TWO_PAGE_QUERY);
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/search\?q=pizza$/);
  await expect(page.locator("li#result-1")).toBeVisible();
  // The layout's live region reads out the new page's status line (lib/site/announce.ts).
  await expect(page.locator("[data-announcer]")).toHaveText(/^Page 1 of \d+ for “pizza”$/);
  // Let the results map load, so its controls are in the page while we Tab.
  await page.getByRole("complementary", { name: "Map" }).locator(".maplibregl-canvas").waitFor({ timeout: 15_000 });

  // 3. Tab to the first result's link. Focus starts at the top of the new page, so every
  //    stop on the way is in the main content (none in the footer or the page left behind).
  const path = await tabUntil(page, (f) => f.resultLink);
  expect(path.every((f) => f.inMain), describe(path)).toBe(true);
  // The map sits beside the list but after it in the page's order: none of its
  // controls stand between the search and the first result.
  expect(path.some((f) => f.inMap), describe(path)).toBe(false);
  expect(path[0], describe(path)).toMatchObject({ tag: "input", name: "q" });
  const first = path.at(-1);
  expect(path.length).toBeLessThan(25);
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/place\//);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(first!.text);

  // 4. Tab through the place page to the footer: the first stop is in the page, the map
  //    takes focus once, and Tab leaves it again (focus never sticks, in the map or anywhere).
  await page.locator(".maplibregl-canvas").waitFor({ timeout: 15_000 });
  const place = await tabUntil(page, (f) => f.inMap);
  expect(place[0].inMain, describe(place)).toBe(true);
  // The details come before the map in the page: their links are passed on the way.
  expect(place.some((f) => f.tag === "a" && !f.inMap), describe(place)).toBe(true);
  // The map's focus ring is drawn inside its frame, which cuts off anything outside it.
  const ring = await page.evaluate(() => {
    const el = document.activeElement as HTMLElement;
    const style = getComputedStyle(el);
    return { canvas: el.classList.contains("maplibregl-canvas"), style: style.outlineStyle, offset: parseFloat(style.outlineOffset) };
  });
  expect(ring).toMatchObject({ canvas: true, style: "solid" });
  expect(ring.offset).toBeLessThanOrEqual(-2);
  const rest = await tabUntil(page, (f) => f.inFooter);
  expect(rest.filter((f) => f.inMap && f.tag === "canvas"), describe(rest)).toHaveLength(0);
});
