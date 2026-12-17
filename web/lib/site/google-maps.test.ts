import { describe, expect, it } from "vitest";

import { googleMapsUrl } from "./google-maps";

describe("Google Maps link", () => {
  it("is a Maps URLs search for the name and address, with api=1", () => {
    const url = new URL(googleMapsUrl("Ernesto's Pizza", "69 Salem St, Boston"));
    expect(url.origin + url.pathname).toBe("https://www.google.com/maps/search/");
    expect(url.searchParams.get("api")).toBe("1");
    expect(url.searchParams.get("query")).toBe("Ernesto's Pizza, 69 Salem St, Boston");
    expect([...url.searchParams.keys()]).toEqual(["api", "query"]); // no key, nothing else
  });

  it("falls back to the city when the place has no address", () => {
    const url = new URL(googleMapsUrl("Dumpling Cafe", null));
    expect(url.searchParams.get("query")).toBe("Dumpling Cafe, Boston, Massachusetts"); // config/cities.json
  });

  it("encodes the query, so a name with & or # stays one parameter", () => {
    const url = new URL(googleMapsUrl("Rock & Roll #1", "1 Main St"));
    expect(url.searchParams.get("query")).toBe("Rock & Roll #1, 1 Main St");
    expect(url.hash).toBe("");
  });
});
