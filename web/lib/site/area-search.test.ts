import { describe, expect, it } from "vitest";

import { MAX_Q_CHARS } from "@/lib/api/schemas";
import { CITIES } from "@/lib/search/config";
import { parseQuery } from "@/lib/search/parse";

import { areaQuery } from "./area-search";
import { AREAS } from "./areas";

describe("a search from a neighborhood's page", () => {
  it("adds the neighborhood to the words", () => {
    expect(areaQuery("pizza", "north-end")).toBe("pizza in the North End");
    expect(areaQuery("  quiet cafe ", "back-bay")).toBe("quiet cafe in Back Bay");
    expect(areaQuery("tacos", "cambridge")).toBe("tacos in Cambridge");
  });

  it("is understood as that place, for every page the site has", () => {
    for (const a of AREAS) {
      const parsed = parseQuery(areaQuery("pizza", a.slug), CITIES);
      expect(parsed.city?.slug, a.name).toBe("boston");
      // A neighborhood is searched by where it is; a town by its name, in the addresses.
      if (a.kind === "neighborhood") expect(parsed.area, a.name).not.toBeNull();
      else expect(parsed.matchText, a.name).toBe(`pizza ${a.name.toLowerCase()}`);
    }
  });

  it("leaves words that name a place of their own", () => {
    for (const q of ["pizza in back bay", "ramen in cambridge", "tacos in boston", "sushi in new york"]) {
      expect(areaQuery(q, "north-end"), q).toBe(q);
    }
  });

  it("leaves the words when the area is none of the site's", () => {
    for (const slug of ["nowhere", "", "__proto__", "North End"]) expect(areaQuery("pizza", slug)).toBe("pizza");
    expect(areaQuery("  ", "north-end")).toBe("  ");
  });

  it("leaves words with no room for the name, so a search is never refused for it", () => {
    const fits = "a".repeat(MAX_Q_CHARS - " in the North End".length);
    expect(areaQuery(fits, "north-end")).toHaveLength(MAX_Q_CHARS);
    expect(areaQuery(`${fits}a`, "north-end")).toBe(`${fits}a`);
  });
});
