import { type APIRequestContext, expect, test } from "@playwright/test";

import { deployedTarget } from "./deployed";

// The daily search budget (docs/PLAN.md 9.0), seen from a browser: a search the visitor makes
// counts once, the same search again comes from the page's cache, and pages that don't search
// count nothing. Runs in its own project after every other suite (playwright.config.ts), so
// no other test's searches land on the count in between; against the local build only, since
// production's count is real.

test.skip(!!deployedTarget(), "local only: production's search budget is real");

async function used(request: APIRequestContext): Promise<number> {
  const res = await request.get("/api/v1/health?db=1");
  expect(res.status()).toBe(200);
  return (await res.json()).searchBudget.used;
}

test("a search counts once, and a repeat or a page without a search counts nothing", async ({ page, request }) => {
  const start = await used(request);
  await page.goto("/search?q=sushi+for+the+budget+check");
  expect(await used(request)).toBe(start + 1);
  await page.goto("/search?q=sushi+for+the+budget+check");
  expect(await used(request)).toBe(start + 1);
  // The same words with a filter on are a new search, but need no model run (decision F.31).
  await page.getByRole("link", { name: "Takeout", exact: true }).click();
  await expect(page).toHaveURL(/has=takeout/);
  expect(await used(request)).toBe(start + 1);
  await page.goto("/");
  await page.goto("/about");
  await page.goto("/neighborhoods/downtown");
  await page.goto("/neighborhoods/downtown/restaurants");
  expect(await used(request)).toBe(start + 1);
});
