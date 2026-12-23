import { describe, expect, it } from "vitest";

import { areaPath } from "@/lib/site/areas";
import { sitePlacePath } from "@/lib/site/paths";
import { searchPath } from "@/lib/site/search-path";

import robots from "./robots";

const { rules } = robots();
const kept = (path: string) => [rules].flat().every((r) => ![r.disallow ?? []].flat().some((d) => path.startsWith(d)));

describe("robots.txt", () => {
  it("speaks to every robot", () => {
    expect([rules].flat().map((r) => r.userAgent)).toEqual(["*"]);
  });

  it("keeps robots off the pages that each cost something: places, searches and the API", () => {
    for (const path of [sitePlacePath("overture:1"), searchPath({ q: "pizza" }), "/api/v1/places/overture:1"]) {
      expect(kept(path), path).toBe(false);
    }
  });

  it("lets them read the rest", () => {
    for (const path of ["/", "/about", "/how-it-works", areaPath(), areaPath("north-end"), areaPath("north-end", "cafes", 2)]) {
      expect(kept(path), path).toBe(true);
    }
  });
});
