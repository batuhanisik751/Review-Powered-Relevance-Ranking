import { describe, expect, it } from "vitest";

import { featuresFrom, searchPath, toggled } from "./search-path";

describe("searchPath", () => {
  it("names only what the search has", () => {
    expect(searchPath({ q: "pizza" })).toBe("/search?q=pizza");
    expect(searchPath({ q: "pizza & beer", city: "boston", page: 1, has: [] })).toBe("/search?q=pizza+%26+beer&city=boston");
  });

  it("keeps open now, between the features and the page (decision F.36)", () => {
    expect(searchPath({ q: "cafe", has: ["wifi"], open: true, page: 2 })).toBe("/search?q=cafe&has=wifi&open=now&page=2");
    expect(searchPath({ q: "cafe", open: false })).toBe("/search?q=cafe");
  });

  it("writes the filters sorted, so one search has one address", () => {
    const path = "/search?q=cafe&has=outdoor_seating%2Cwifi&page=2";
    expect(searchPath({ q: "cafe", has: ["wifi", "outdoor_seating"], page: 2 })).toBe(path);
    expect(searchPath({ q: "cafe", has: ["outdoor_seating", "wifi"], page: 2 })).toBe(path);
  });
});

describe("featuresFrom", () => {
  it("reads an address's filters, sorted and each once, blanks aside", () => {
    expect(featuresFrom("wifi, outdoor_seating,,wifi")).toEqual(["outdoor_seating", "wifi"]);
    for (const none of [undefined, "", " ", ","]) expect(featuresFrom(none)).toEqual([]);
  });
});

describe("toggled", () => {
  it("puts a filter on, or takes it off", () => {
    expect(toggled(["wifi"], "delivery")).toEqual(["delivery", "wifi"]);
    expect(toggled(["delivery", "wifi"], "wifi")).toEqual(["delivery"]);
  });
});
