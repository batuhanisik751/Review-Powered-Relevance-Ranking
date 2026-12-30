import { describe, expect, it } from "vitest";

import { areaPath } from "@/lib/site/areas";
import { sitePlacePath } from "@/lib/site/paths";
import { searchPath } from "@/lib/site/search-path";

import robots from "./robots";

const rules = [robots().rules].flat();
/** Whether a robot may read a path: by the rules that name it, or else by those for all. */
function allowed(robot: string, path: string): boolean {
  const mine = rules.filter((r) => [r.userAgent].flat().includes(robot));
  const obeyed = mine.length > 0 ? mine : rules.filter((r) => r.userAgent === "*");
  expect(obeyed).toHaveLength(1);
  return ![obeyed[0].disallow ?? []].flat().some((d) => path.startsWith(d));
}
const PLACE = sitePlacePath("overture:1");
const COSTLY = [searchPath({ q: "pizza" }), "/api/v1/places/overture:1"];
const FREE = ["/", "/about", "/how-it-works", areaPath(), areaPath("north-end"), areaPath("north-end", "cafes", 2)];

describe("robots.txt", () => {
  it("keeps robots off the pages that each cost something: places, searches and the API", () => {
    for (const path of [PLACE, ...COSTLY]) expect(allowed("Googlebot", path), path).toBe(false);
  });

  it("lets them read the rest", () => {
    for (const path of FREE) expect(allowed("Googlebot", path), path).toBe(true);
  });

  it("lets the robots that draw a shared link's preview read a place's page too, and nothing costlier", () => {
    for (const robot of ["LinkedInBot", "Twitterbot", "facebookexternalhit"]) {
      for (const path of [PLACE, ...FREE]) expect(allowed(robot, path), `${robot} ${path}`).toBe(true);
      for (const path of COSTLY) expect(allowed(robot, path), `${robot} ${path}`).toBe(false);
    }
  });
});
