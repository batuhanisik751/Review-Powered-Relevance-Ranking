import type { Page } from "@playwright/test";

import { mapStyleUrl } from "../lib/site/map";

// Specs that only need a map to be there answer MapLibre's request for OpenFreeMap's style
// with an empty style of their own (no sources, so no tiles are asked for), so they don't
// wait on OpenFreeMap's servers: on 14 Dec one of them ran past its time limit waiting for
// tiles. The map still loads, draws its canvas and controls, and takes focus.
const EMPTY_STYLE = { version: 8, sources: {}, layers: [] };

export async function stubMapStyle(page: Page): Promise<void> {
  // Day and night styles come from the same origin, so one route answers both.
  const origin = new URL(mapStyleUrl("light")).origin;
  await page.route(`${origin}/**`, (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(EMPTY_STYLE) }),
  );
}
