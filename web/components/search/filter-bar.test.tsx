import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { FEATURES } from "@/lib/search/features";

import { FilterBar, FILTERS } from "./FilterBar";

// "Only show places with": a filter per feature (decision F.30).

const html = (node: React.ReactNode) => renderToStaticMarkup(<>{node}</>).replace(/&amp;/g, "&");
const text = (out: string) => out.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
const bar = (over: Partial<React.ComponentProps<typeof FilterBar>> = {}) =>
  html(<FilterBar q="quiet cafe" on={[]} formId="f" {...over} />);
const links = (out: string) => [...out.matchAll(/<a [^>]*href="([^"]+)"[^>]*>(.*?)<\/a>/g)].map((m) => [text(m[2]), m[1]]);

describe("FilterBar", () => {
  it("has every feature once, in words that follow its label", () => {
    expect([...FILTERS].sort()).toEqual([...FEATURES].sort());
    expect(text(bar())).toBe(
      "Only show places with Outdoor seating Takeout Delivery Wheelchair access Wifi Vegetarian options Vegan options Gluten-free options",
    );
    expect(bar()).toMatch(/<div role="group" aria-labelledby="filters"/);
  });

  it("each is a plain link that puts its filter on, back on page 1", () => {
    const [first, ...rest] = links(bar({ city: "boston" }));
    expect(first).toEqual(["Outdoor seating", "/search?q=quiet+cafe&city=boston&has=outdoor_seating"]);
    expect(rest).toHaveLength(7);
  });

  it("one that is on says so and takes itself off, and the others add to it", () => {
    const out = bar({ on: ["wifi"] });
    expect(out).toMatch(/<a [^>]*aria-label="Wifi, on"[^>]*href="\/search\?q=quiet\+cafe"/);
    expect(links(out)).toContainEqual(["Takeout", "/search?q=quiet+cafe&has=takeout%2Cwifi"]);
    expect(out.match(/, on"/g)).toHaveLength(1);
    expect(text(out)).not.toContain("Clear filters"); // the one button does it
  });

  it("two or more can be cleared at once", () => {
    expect(links(bar({ on: ["vegan", "wifi"] }))).toContainEqual(["Clear filters", "/search?q=quiet+cafe"]);
  });

  it("says that places without the feature listed are hidden, only while a filter is on", () => {
    const note = "OpenStreetMap doesn't list features for every place, so some places that fit may be hidden.";
    expect(text(bar({ on: ["wifi"] })).replace(/&#x27;/g, "'")).toContain(note);
    expect(text(bar())).not.toContain("OpenStreetMap");
  });

  it("goes along with a new search from the box: a hidden field of the search form", () => {
    expect(bar({ on: ["vegan", "wifi"], formId: "/search?q=x" })).toContain(
      '<input type="hidden" form="/search?q=x" name="has" value="vegan,wifi"/>',
    );
    expect(bar()).not.toContain("<input");
  });

  it("filters results already on the page with buttons, which a location search needs", () => {
    const out = bar({ on: ["wifi"], onChange: () => {} });
    expect(links(out)).toEqual([]);
    expect(out).toMatch(/<button type="button" aria-pressed="true"[^>]*>.*?Wifi<\/button>/);
    expect(out.match(/aria-pressed="false"/g)).toHaveLength(7);
  });
});
