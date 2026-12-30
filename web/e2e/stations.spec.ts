import { expect, type Page, test } from "@playwright/test";

import { deployedTarget } from "./deployed";
import { CENTER } from "./fixtures";
import { stubMapStyle } from "./map-stub";

// Searching near a T stop, and the stop nearest a place (decision F.42), on the e2e seed: Morning
// Ledger Cafe is 414 m from Park Street and 68 m from Boylston, rounded to 50 m on the page.

test.skip(!!deployedTarget(), "local only: needs the e2e seed's places");
test.beforeEach(async ({ page }) => stubMapStyle(page));

const main = (page: Page) => page.locator("#main");
const cards = (page: Page) => page.locator("main ol > li[id^='result-']").filter({ visible: true });

test("a search near a stop says which stop and its lines, and measures from it", async ({ page }) => {
  await page.goto("/search?q=cafe+near+the+Park+St+T+stop");
  await expect(main(page).getByText("Around Park Street:")).toBeVisible();
  await expect(main(page).getByText("Red Line", { exact: true })).toBeVisible();
  await expect(main(page).getByText("Green Line", { exact: true })).toBeVisible();
  await expect(cards(page).first().getByRole("heading", { level: 2 })).toHaveText("Morning Ledger Cafe");
  await expect(cards(page).first()).toContainText(/\d+ m from Park Street/);
  await expect(main(page).getByText(/ m away/)).toHaveCount(0);
});

test("a neighborhood's search has no stop", async ({ page }) => {
  await page.goto("/search?q=cafe+in+back+bay");
  await expect(cards(page).first()).toContainText(/ away/);
  await expect(main(page).getByText(/^Around /)).toHaveCount(0);
});

test("a place's page says which stop is nearest", async ({ page }) => {
  await page.goto("/search?q=cafe+near+Park+Street+station");
  await cards(page).getByRole("link", { name: "Morning Ledger Cafe", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Morning Ledger Cafe");
  const nearest = page.locator("p").filter({ hasText: "Nearest T stop:", visible: true });
  await expect(nearest).toContainText("Boylston, 50 m");
  await expect(nearest).toContainText("Green Line");
});

test.describe("from the visitor's location", () => {
  test.use({ permissions: ["geolocation"], geolocation: CENTER });

  test("distances stay from the stop the search names", async ({ page }) => {
    await page.goto("/search?q=cafe+near+Park+Street+station");
    await page.getByRole("button", { name: "Use my location" }).click();
    await expect(page.getByRole("status").filter({ hasText: "These results now use your location" })).toBeVisible();
    await expect(main(page).getByText("Around Park Street:").filter({ visible: true })).toHaveCount(1);
    await expect(cards(page).first()).toContainText(/ m from Park Street/);
  });
});
