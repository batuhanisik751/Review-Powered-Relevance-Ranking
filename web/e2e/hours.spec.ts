import { expect, type Page, test } from "@playwright/test";

import { deployedTarget } from "./deployed";
import { CENTER } from "./fixtures";
import { stubMapStyle } from "./map-stub";

// Whether a place is open (decisions F.35 to F.37), on the e2e seed: two places never close, one never
// opens, three have hours, and one has hours the site can't read. The browser's clock is set; the
// server's isn't, so tests of the button look only at places whose answer is the same at any time.

test.skip(!!deployedTarget(), "local only: needs the e2e seed's places");
test.beforeEach(async ({ page }) => stubMapStyle(page));

const TUESDAY_NOON = new Date("2027-01-05T17:00:00Z"); // by Boston's clock
const results = (page: Page) => page.locator("main ol > li[id^='result-']").filter({ visible: true });
const card = (page: Page, name: string) => results(page).filter({ has: page.getByRole("heading", { name, exact: true }) });
const filters = (page: Page) => page.getByRole("group", { name: "Filters" });

test.describe("the open or closed line", () => {
  test.use({ timezoneId: "Asia/Tokyo" }); // a visitor planning a trip still sees Boston's time

  test("says until when a place is open, or when it opens, by Boston's clock", async ({ page }) => {
    await page.clock.setFixedTime(TUESDAY_NOON);
    await page.goto("/search?q=pizza");
    await expect(card(page, "Harborlight Pizza").getByText("Open 24 hours", { exact: true })).toBeVisible();
    await expect(card(page, "Brick Oven Thirteen").getByText("Open until 10 PM", { exact: true })).toBeVisible();
    await expect(card(page, "Slice Lane Pizzeria").getByText("Open until 3 PM", { exact: true })).toBeVisible();
    await expect(card(page, "Corner Crust").getByText("Closed, opens 5 PM Fri", { exact: true })).toBeVisible();
    // Not known: no line, rather than a guess.
    await expect(card(page, "Pie Theory Kitchen")).toBeVisible();
    await expect(card(page, "Pie Theory Kitchen").getByText(/^(Usually )?(Open|Closed)/)).toHaveCount(0);
  });

  test("keeps up while the page stays open", async ({ page }) => {
    await page.clock.install({ time: new Date("2027-01-05T19:58:30Z") }); // Tuesday 2:58 PM
    await page.goto("/search?q=pizza");
    await expect(card(page, "Slice Lane Pizzeria").getByText("Open until 3 PM", { exact: true })).toBeVisible();
    await page.clock.runFor(120_000);
    await expect(card(page, "Slice Lane Pizzeria").getByText("Closed, opens 8 AM tomorrow", { exact: true })).toBeVisible();
  });

  test("promises less on a holiday", async ({ page }) => {
    await page.clock.setFixedTime(new Date("2026-12-25T17:00:00Z"));
    await page.goto("/search?q=pizza");
    await expect(card(page, "Brick Oven Thirteen").getByText("Usually open until 10 PM", { exact: true })).toBeVisible();
    await expect(card(page, "Corner Crust").getByText("Usually closed now", { exact: true })).toBeVisible();
  });

  test("is on a neighborhood's list and a shared list too", async ({ page }) => {
    await page.clock.setFixedTime(TUESDAY_NOON);
    await page.goto("/list#want=overture%3Ae2e-02&overture%3Ae2e-05");
    await expect(page.getByRole("heading", { name: "Brick Oven Thirteen" })).toBeVisible();
    await expect(page.getByText("Open until 10 PM", { exact: true })).toHaveCount(1);
    await page.goto("/neighborhoods/chinatown/pizza");
    await expect(page.getByText("Open until 10 PM", { exact: true })).toHaveCount(1); // Brick Oven Thirteen
    await expect(page.getByText("Open until 3 PM", { exact: true })).toHaveCount(1); // Slice Lane Pizzeria
  });
});

test("a place's page has its week, and its kept HTML says nothing about now", async ({ page, request }) => {
  await page.clock.setFixedTime(TUESDAY_NOON);
  await page.goto("/place/overture:e2e-03");
  const hours = page.getByRole("region", { name: "Hours" });
  await expect(hours.getByText("Open until 3 PM", { exact: true })).toBeVisible();
  await expect(hours.getByRole("row")).toHaveCount(7);
  await expect(hours.getByRole("row", { name: "Monday 8 AM to 3 PM" })).toBeVisible();
  await expect(hours.getByRole("row", { name: "Sunday Closed" })).toBeVisible();
  const html = await (await request.get("/place/overture:e2e-03")).text();
  expect(html).toContain("8 AM to 3 PM");
  expect(html).not.toMatch(/Open until|Closed, opens|Usually/);

  await page.goto("/place/overture:e2e-05");
  await expect(hours).toContainText("bostonbites can't be sure what they mean");
  await page.goto("/place/overture:e2e-08");
  await expect(hours).toContainText("Hours aren't listed.");
});

test.describe("the Open now button", () => {
  test("keeps only places known to be open, goes with the others, and stays on", async ({ page }) => {
    await page.goto("/search?q=pizza");
    await filters(page).getByRole("link", { name: "Open now", exact: true }).click();
    await expect(page).toHaveURL(/\/search\?q=pizza&open=now$/);
    await expect(filters(page)).toContainText("Most places have no hours listed, so some open places are missing here.");
    await expect(card(page, "Harborlight Pizza")).toHaveCount(1);
    await expect(card(page, "Tidewater Coffee")).toHaveCount(1);
    await expect(card(page, "Morning Ledger Cafe")).toHaveCount(0); // never open
    await expect(card(page, "Pie Theory Kitchen")).toHaveCount(0); // hours it can't read
    await expect(card(page, "Quiet Grain Bakery")).toHaveCount(0); // none listed
    await expect(page.locator("[data-announcer]")).toHaveText(/^Page 1 of 1 for “pizza”, only places listed as open at (noon|midnight|\d+(:\d\d)? [AP]M)$/);

    await filters(page).getByRole("link", { name: "Wifi", exact: true }).click();
    await expect(page).toHaveURL(/\/search\?q=pizza&has=wifi&open=now$/);
    await expect(results(page)).toHaveCount(1);
    await page.getByLabel("Describe the place you want").fill("noodles");
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/\/search\?q=noodles&has=wifi&open=now$/);
    await filters(page).getByRole("link", { name: "Clear filters" }).click();
    await expect(page).toHaveURL(/\/search\?q=noodles$/);
    await expect(results(page)).toHaveCount(20);
  });

  test("a list left open, or gone back to, says what time it is for until it is checked again", async ({ page }) => {
    await page.clock.install();
    await page.goto("/search?q=pizza&open=now");
    const note = filters(page).getByText("Only places listed as open right now.");
    const old = filters(page).getByText(/^This list is for .+, and places may have opened or closed since\./);
    await expect(note).toBeVisible();
    await page.clock.fastForward("04:00:00");
    await expect(old).toBeVisible();
    await expect(note).toHaveCount(0);
    await card(page, "Harborlight Pizza").getByRole("link", { name: "Harborlight Pizza", exact: true }).click();
    await expect(page).toHaveURL(/\/place\//);
    await page.goBack();
    await expect(old).toBeVisible();

    // The browser's clock right again, as when the server answers for the time it is.
    await page.clock.setSystemTime(new Date());
    const asked = page.waitForRequest((r) => r.url().includes("/search?") && r.url().includes("open=now"));
    await filters(page).getByRole("button", { name: "Check again" }).focus();
    await page.keyboard.press("Enter");
    await asked;
    await page.clock.runFor(60_000);
    await expect(note).toBeVisible();
    await expect(filters(page)).toBeFocused(); // the button is gone, the keyboard isn't lost
  });

  test("another time in the address gives a message, not an error page", async ({ page }) => {
    await page.goto("/search?q=pizza&open=tomorrow");
    await expect(page.locator("#main section").getByText('open takes only "now".')).toBeVisible();
  });
});

test.describe("without JavaScript", () => {
  test.use({ javaScriptEnabled: false });

  test("the button and the week still work, and a card says where the hours are", async ({ page }) => {
    await page.goto("/search?q=pizza");
    await expect(card(page, "Brick Oven Thirteen").getByText("Hours are on this place's page.")).toBeVisible();
    await filters(page).getByRole("link", { name: "Open now", exact: true }).click();
    await expect(card(page, "Harborlight Pizza")).toHaveCount(1);
    await expect(card(page, "Morning Ledger Cafe")).toHaveCount(0);
    await page.goto("/place/overture:e2e-02");
    const hours = page.getByRole("region", { name: "Hours" });
    await expect(hours.getByRole("row", { name: "Friday 11 AM to 10 PM" })).toBeVisible();
    await expect(hours.getByText("Hours are on this place's page.")).toBeHidden();
  });
});

test.describe("from the visitor's location", () => {
  test.use({ permissions: ["geolocation"], geolocation: CENTER });

  test("open now searches again from the same position, in the body and not the address", async ({ page }) => {
    const bodies: Record<string, unknown>[] = [];
    page.on("request", (r) => {
      if (r.method() === "POST") bodies.push(r.postDataJSON());
    });
    await page.goto("/search?q=pizza");
    await page.getByRole("button", { name: "Use my location" }).click();
    await expect(page.getByText("These results now use your location.")).toBeVisible();
    await filters(page).getByRole("button", { name: "Open now", exact: true }).click();
    await expect(page.getByText(/^These results now use your location, only places listed as open at /)).toBeVisible();
    await expect(filters(page).getByRole("button", { name: "Open now", exact: true })).toHaveAttribute("aria-pressed", "true");
    await expect(card(page, "Harborlight Pizza")).toHaveCount(1);
    await expect(card(page, "Morning Ledger Cafe")).toHaveCount(0);
    expect(bodies.map((b) => b.open)).toEqual([undefined, "now"]);
  });
});
