import { expect, test } from "@playwright/test";

import { deployedTarget } from "./deployed";

// Visitor ratings (decision F.25) seen from a browser: a new rating shows on the place's page and
// on a search page listing it at their next view, though both pages are cached. Local only:
// production's ratings are real.

test.skip(!!deployedTarget(), "local only: production's ratings are real");

const KEY = "overture:e2e-01"; // Harborlight Pizza in tests/fixtures/e2e_seed.json

test("a new rating shows on the place page and on a search listing it at the next view", async ({ page, request }) => {
  await page.goto(`/place/${KEY}`);
  await expect(page.getByText("No ratings yet.")).toBeVisible();
  await page.goto("/search?q=harborlight+pizza");
  await expect(page.getByRole("article").filter({ hasText: "Harborlight Pizza" }).getByText("No ratings yet.")).toBeVisible();

  for (const stars of [5, 4, 3]) {
    const res = await request.post("/api/v1/ratings", { data: { place: KEY, stars } });
    expect(res.status()).toBe(200);
  }

  await page.goto(`/place/${KEY}`);
  await expect(page.getByText("4.0 out of 5 from 3 ratings by bostonbites visitors")).toBeVisible();
  await page.goto("/search?q=harborlight+pizza");
  const card = page.getByRole("article").filter({ hasText: "Harborlight Pizza" });
  await expect(card.getByText("4.0 out of 5 from 3 ratings by bostonbites visitors")).toBeVisible();
});

test("a visitor rates a place with the keyboard alone, and this device remembers it", async ({ page }) => {
  await page.goto("/place/overture:e2e-02"); // Brick Oven Thirteen
  const group = page.getByRole("group", { name: "Rate this place" });
  await group.getByRole("radio", { name: "1 star" }).focus();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await expect(group.getByRole("radio", { name: "4 stars" })).toBeChecked();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "Save rating" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByText("Saved. Thank you.")).toBeVisible();
  // The page's own summary is refreshed in place, with no second one beside the form.
  await expect(page.getByText("1 rating so far; the average shows from 3.")).toHaveCount(1);
  await expect(page.getByText("No ratings yet.")).toHaveCount(0);
  await page.reload();
  await expect(page.getByText("You rated this 4 stars on this device.")).toBeVisible();
});
