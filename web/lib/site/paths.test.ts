import { describe, expect, it } from "vitest";

import { keyFromSegments, sitePlacePath } from "./paths";

const AWKWARD = [
  "osm:node/1",
  "overture:0285432e-8898-4089-9d8f-ee6515024406",
  "wikivoyage:Boston/Charlestown#Sorelle Bakery and Café", // NFC
  "wikivoyage:Boston/Charlestown#Sorelle Bakery and Café", // NFD
  "wikivoyage:Test/Page#Lantern Room",
];

describe("site place paths", () => {
  it("encodes each part and keeps : and / readable", () => {
    expect(sitePlacePath("osm:node/1")).toBe("/place/osm:node/1");
    expect(sitePlacePath("wikivoyage:Test/Page#Lantern Room")).toBe(
      "/place/wikivoyage:Test/Page%23Lantern%20Room",
    );
  });

  it("sitePlacePath round-trips awkward keys, from encoded segments", () => {
    for (const key of AWKWARD) {
      const segments = sitePlacePath(key).split("/").slice(2);
      expect(keyFromSegments(segments)).toBe(key);
    }
  });

  it("round-trips from segments the framework already decoded", () => {
    for (const key of AWKWARD) {
      expect(keyFromSegments(key.split("/"))).toBe(key);
    }
  });

  it("keeps a segment whose % isn't an escape", () => {
    expect(keyFromSegments(["overture:100%", "x"])).toBe("overture:100%/x");
  });
});
