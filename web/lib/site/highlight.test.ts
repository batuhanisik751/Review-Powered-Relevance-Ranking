import { describe, expect, it } from "vitest";

import { namedFeatures } from "@/lib/search/features";

import attributesJson from "../../../config/attributes.json";

import { attributeLabel, formatCategories, formatDistance, missingLabel, unlistedAttributes } from "./format";
import { highlightSegments } from "./highlight";

const join = (segs: { text: string }[]) => segs.map((s) => s.text).join("");

describe("highlightSegments", () => {
  it("segments cover the text exactly once", () => {
    const text = "Slice Theory Pizza. Pizza restaurant. Takeout.";
    const segs = highlightSegments(text, [
      [13, 18],
      [20, 25],
    ]);
    expect(join(segs)).toBe(text);
    expect(segs.filter((s) => s.marked).map((s) => s.text)).toEqual(["Pizza", "Pizza"]);
  });

  it("merges overlapping and touching spans, in any order", () => {
    const segs = highlightSegments("abcdefgh", [
      [4, 6],
      [1, 3],
      [2, 5],
    ]);
    expect(segs).toEqual([
      { text: "a", marked: false },
      { text: "bcdef", marked: true },
      { text: "gh", marked: false },
    ]);
  });

  it("clamps spans past the end and drops empty or reversed ones", () => {
    const segs = highlightSegments("abc", [
      [2, 99],
      [-5, 0],
      [2, 1],
    ]);
    expect(segs).toEqual([
      { text: "ab", marked: false },
      { text: "c", marked: true },
    ]);
  });

  it("no highlights is one plain segment; empty text is none", () => {
    expect(highlightSegments("abc", [])).toEqual([{ text: "abc", marked: false }]);
    expect(highlightSegments("", [[0, 1]])).toEqual([]);
  });
});

describe("format helpers", () => {
  it("formatDistance: metres under 1 km, rounded to 50 m; one decimal above", () => {
    expect(formatDistance(0.012)).toBe("50 m");
    expect(formatDistance(0.349)).toBe("350 m");
    expect(formatDistance(0.99)).toBe("1.0 km");
    expect(formatDistance(2.44)).toBe("2.4 km");
  });

  it("attributeLabel uses config/attributes.json's words, in sentence case", () => {
    expect(attributeLabel("outdoor_seating")).toBe("Outdoor seating");
    expect(attributeLabel("wheelchair")).toBe("Wheelchair accessible");
    expect(attributeLabel("gluten_free")).toBe("Gluten-free options");
    expect(attributeLabel("unknown_thing")).toBe("Unknown thing");
  });

  it.each([
    // OpenStreetMap's diet:*=no means none, or not reliably, so these don't say there are none.
    ["vegan", "Few or no vegan options", "Vegan options not listed"],
    ["vegetarian", "Few or no vegetarian options", "Vegetarian options not listed"],
    ["gluten_free", "Few or no gluten-free options", "Gluten-free options not listed"],
    ["outdoor_seating", "No outdoor seating", "Outdoor seating not listed"],
    ["wheelchair", "Not wheelchair accessible", "Wheelchair access not listed"],
    ["takeout", "No takeout", "Takeout not listed"],
    ["delivery", "No delivery", "Delivery not listed"],
    ["wifi", "No wifi", "Wifi not listed"],
    ["unknown_thing", "No unknown thing", "Unknown thing not listed"],
  ])("missingLabel keeps %s known to be absent apart from not listed", (key, no, unknown) => {
    expect(missingLabel(key, "no")).toBe(no);
    expect(missingLabel(key, "unknown")).toBe(unknown);
  });

  it("missingLabel says what a limited feature is, and every feature has its own words", () => {
    expect(missingLabel("wheelchair", "limited")).toBe("Limited wheelchair access");
    for (const { key, missing_words } of attributesJson.attributes) {
      expect(missing_words.no, key).toBeTruthy();
      expect(missing_words.unlisted, key).toBeTruthy();
    }
  });

  it("namedFeatures finds the features a text names, in the words a search would use, whole words only", () => {
    expect([...namedFeatures(["Free Wi-Fi connections available", "Cozy outdoor patio seating"])].sort()).toEqual([
      "outdoor_seating",
      "wifi",
    ]);
    expect([...namedFeatures(["vegan_restaurant"])].sort()).toEqual(["vegan", "vegetarian"]); // vegan is vegetarian too
    expect([...namedFeatures(["Violette Gluten Free Bakery"])]).toEqual(["gluten_free"]);
    expect(namedFeatures(["Veganville", "The Patios", ""]).size).toBe(0);
  });

  it("unlistedAttributes leaves out what the data or the text on the page speaks of", () => {
    expect(unlistedAttributes({ wifi: false, vegan: true }, ["Takeout and delivery"])).toEqual([
      "gluten-free options",
      "outdoor seating",
      "wheelchair access",
    ]);
  });

  it("formatCategories: readable, without repeats, at most 3", () => {
    expect(formatCategories(["pizza_restaurant", "restaurant", "pizza", "italian"])).toBe(
      "Pizza restaurant, restaurant, pizza",
    );
    expect(formatCategories(["cafe", "cafe"])).toBe("Cafe");
    expect(formatCategories([])).toBe("");
  });
});
