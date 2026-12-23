import { describe, expect, it } from "vitest";

import { AREA_LISTS, areaAt, areaBySlug, areaPath, AREAS, areasOf, inSentence, nearestOutline } from "./areas";

describe("the areas with a page", () => {
  it("are 25 neighborhoods and 17 towns, each with its own address", () => {
    expect(areasOf("neighborhood")).toHaveLength(25);
    expect(areasOf("town")).toHaveLength(17);
    expect(new Set(AREAS.map((a) => a.slug)).size).toBe(AREAS.length);
    for (const a of AREAS) expect(a.slug).toMatch(/^[a-z]+(-[a-z]+)*$/);
  });

  it("are found by address, and nothing else is", () => {
    expect(areaBySlug("north-end")?.name).toBe("North End");
    for (const slug of ["", "North-End", "boston", "constructor", "__proto__", "north-end/", "nowhere"]) {
      expect(areaBySlug(slug), slug).toBeNull();
    }
  });
});

describe("which area a point is in", () => {
  // Positions from the live index's own places, read 2026-12-22.
  it.each([
    [42.3654, -71.0569, "north-end"], // Thacher Street
    [42.3601, -71.0589, "downtown"], // the old City Hall's block
    [42.3503, -71.081, "back-bay"], // Copley's north side
    [42.3736, -71.1189, "cambridge"], // Harvard Square: Cambridge has one page, not its own neighborhoods
    [42.3876, -71.0995, "somerville"],
    [42.2529, -71.0023, "quincy"],
  ])("%f, %f is in %s", (lat, lon, slug) => {
    expect(areaAt(lat, lon)?.slug).toBe(slug);
  });

  it("a pier just outside the outlines goes with the nearest one", () => {
    // 250 Northern Ave, on the fish pier: 16 m from the Seaport's outline.
    const seaport = areaBySlug("seaport")!;
    const [lon, lat] = seaport.polygons[0].outer.reduce((a, b) => (b[1] > a[1] ? b : a)); // its north tip
    expect(areaAt(lat + 0.0005, lon)?.slug).toBe("seaport"); // about 55 m north, in the harbor
    expect(areaAt(lat + 0.02, lon)?.slug).not.toBe("seaport"); // 2 km north
  });

  it("far away is in none", () => {
    expect(areaAt(42.27, -71.8)).toBeNull(); // Worcester
    expect(areaAt(0, 0)).toBeNull();
    expect(areaAt(NaN, NaN)).toBeNull();
  });

  it("measures to the nearest side of an outline, in meters", () => {
    const square = { outer: [[-71, 42], [-70.99, 42], [-70.99, 42.01], [-71, 42.01], [-71, 42]] as [number, number][], inner: [] };
    expect(nearestOutline([square], 42.02, -70.995)).toBeCloseTo(1113.2, 0);
    expect(nearestOutline([square], 42.005, -71.001)).toBeCloseTo(82.7, 0);
  });
});

describe("addresses and words", () => {
  it("gives one address per list page", () => {
    expect(areaPath("north-end")).toBe("/neighborhoods/north-end");
    expect(areaPath("north-end", "cafes")).toBe("/neighborhoods/north-end/cafes");
    expect(areaPath("north-end", "cafes", 1)).toBe("/neighborhoods/north-end/cafes");
    expect(areaPath("north-end", "cafes", 3)).toBe("/neighborhoods/north-end/cafes/3");
  });

  it("has a list for each kind of place, and one for the travel guide", () => {
    expect(AREA_LISTS.map((l) => l.slug)).toEqual([
      "restaurants",
      "cafes",
      "bars",
      "pizza",
      "bakeries",
      "fast-food",
      "desserts",
      "travel-guide",
    ]);
    expect(AREA_LISTS.filter((l) => l.kind === null).map((l) => l.slug)).toEqual(["travel-guide"]);
  });

  it("says the name as people do in a sentence", () => {
    expect(inSentence(areaBySlug("north-end")!)).toBe("the North End");
    expect(inSentence(areaBySlug("seaport")!)).toBe("the Seaport");
    expect(inSentence(areaBySlug("leather-district")!)).toBe("the Leather District");
    expect(inSentence(areaBySlug("back-bay")!)).toBe("Back Bay");
    expect(inSentence(areaBySlug("cambridge")!)).toBe("Cambridge");
  });
});
