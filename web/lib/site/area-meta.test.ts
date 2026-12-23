import { describe, expect, it } from "vitest";

import { areaMetadata } from "./area-meta";
import { areaBySlug, listFromPath } from "./areas";

const NORTH_END = areaBySlug("north-end")!;

describe("a neighborhood page's title and description", () => {
  it("names the neighborhood and its city, or the town and its state", () => {
    expect(areaMetadata(NORTH_END)).toEqual({
      title: "North End",
      description: "Places to eat and drink in the North End, Boston, on a map and by kind.",
    });
    expect(areaMetadata(areaBySlug("cambridge"))).toMatchObject({
      description: "Places to eat and drink in Cambridge, Massachusetts, on a map and by kind.",
    });
  });

  it("tells a list's pages apart", () => {
    expect(areaMetadata(NORTH_END, { list: "cafes", page: 1 })).toMatchObject({ title: "Cafés in the North End" });
    expect(areaMetadata(NORTH_END, { list: "cafes", page: 2 })).toMatchObject({ title: "Cafés in the North End, page 2" });
  });

  it("keeps a resting page out of search engines", () => {
    expect(areaMetadata(NORTH_END, null, true)).toMatchObject({ title: "North End", robots: { index: false } });
    expect(areaMetadata(null)).toEqual({ title: "Neighborhood" });
  });
});

describe("a list's address", () => {
  it("is its name, and a number from the second page on", () => {
    expect(listFromPath(["cafes"])).toEqual({ list: "cafes", page: 1 });
    expect(listFromPath(["cafes", "2"])).toEqual({ list: "cafes", page: 2 });
    expect(listFromPath(["cafes", "10"])).toEqual({ list: "cafes", page: 10 });
  });

  it("has no other spelling, so each page is kept once", () => {
    const wrong = [[], ["cafes", "1"], ["cafes", "0"], ["cafes", "02"], ["cafes", "2.0"], ["cafes", "-2"], ["cafes", "2", "x"], ["cafes", "9999999"], ["tea"]];
    for (const path of wrong) expect(listFromPath(path), path.join("/")).toBeNull();
  });
});
