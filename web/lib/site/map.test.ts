import { describe, expect, expectTypeOf, it } from "vitest";

import type { ResultsMap } from "@/components/map/ResultsMap";

import { boundsFor, MAP_ATTRIBUTION, mapStyleUrl, ONE_POINT_PAD_DEG, osmNoteUrl, osmPinUrl, osmRecordUrl } from "./map";

describe("map helpers", () => {
  it("the style is OpenFreeMap's positron by day and its dark style at night, with its attribution words", () => {
    expect(mapStyleUrl("light")).toBe("https://tiles.openfreemap.org/styles/positron");
    expect(mapStyleUrl("dark")).toBe("https://tiles.openfreemap.org/styles/dark");
    expect(MAP_ATTRIBUTION).toBe("OpenFreeMap © OpenMapTiles Data from OpenStreetMap");
  });

  it("boundsFor covers every point", () => {
    expect(
      boundsFor([
        { lat: 42.35, lon: -71.06 },
        { lat: 42.4, lon: -71.12 },
        { lat: 42.3, lon: -71.0 },
      ]),
    ).toEqual([
      [-71.12, 42.3],
      [-71.0, 42.4],
    ]);
  });

  it("boundsFor null for none", () => {
    expect(boundsFor([])).toBeNull();
    expect(boundsFor([{ lat: Number.NaN, lon: 1 }])).toBeNull();
  });

  it("boundsFor pads one point", () => {
    expect(boundsFor([{ lat: 42.35, lon: -71.06 }])).toEqual([
      [-71.06 - ONE_POINT_PAD_DEG, 42.35 - ONE_POINT_PAD_DEG],
      [-71.06 + ONE_POINT_PAD_DEG, 42.35 + ONE_POINT_PAD_DEG],
    ]);
  });

  it("osmPinUrl links to the point on openstreetmap.org", () => {
    expect(osmPinUrl(42.3588336, -71.0578303)).toBe(
      "https://www.openstreetmap.org/?mlat=42.35883&mlon=-71.05783#map=18/42.35883/-71.05783",
    );
  });

  it("osmNoteUrl opens a new note at the point, close enough that OpenStreetMap allows one", () => {
    // Read in openstreetmap-website's app/assets/javascripts/index_modules/new_note.js: the marker
    // is put at ?lat=&lon=, and adding is off when the map is zoomed out.
    expect(osmNoteUrl(42.3588336, -71.0578303)).toBe(
      "https://www.openstreetmap.org/note/new?lat=42.35883&lon=-71.05783#map=19/42.35883/-71.05783",
    );
  });

  it("osmRecordUrl links a node, way or relation, and nothing else", () => {
    expect(osmRecordUrl("node/42")).toBe("https://www.openstreetmap.org/node/42");
    expect(osmRecordUrl("way/7")).toBe("https://www.openstreetmap.org/way/7");
    for (const bad of [null, "", "node/", "node/4/2", "user/42", "node/42#x", "../node/42"]) {
      expect(osmRecordUrl(bad)).toBeNull();
    }
  });

  it("no user position is passed to the map", () => {
    // ResultsMap takes the results, their first rank and which placement it is, and
    // nothing that could carry the visitor's position.
    type Props = Parameters<typeof ResultsMap>[0];
    expectTypeOf<keyof Props>().toEqualTypeOf<"results" | "first" | "layout">();
    expectTypeOf<Props["layout"]>().toEqualTypeOf<"phone" | "wide">();
    expectTypeOf<Props>().not.toHaveProperty("lat");
    expectTypeOf<Props>().not.toHaveProperty("lon");
  });
});
