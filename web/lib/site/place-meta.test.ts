import { describe, expect, it } from "vitest";

import type { PlaceView } from "@/lib/api/place";

import { placeMetadata } from "./place-meta";

describe("placeMetadata", () => {
  it("a resting place page asks search engines not to index it", () => {
    expect(placeMetadata({ kind: "resting" })).toEqual({ title: "Place", robots: { index: false } });
  });

  it("a place's page is titled with its name and described by its kinds and address", () => {
    const place = { name: "Sorelle", categories: ["bakery", "cafe"], address: "100 City Sq" } as PlaceView;
    expect(placeMetadata({ kind: "place", place })).toEqual({ title: "Sorelle", description: "Bakery, cafe. 100 City Sq" });
  });
});
