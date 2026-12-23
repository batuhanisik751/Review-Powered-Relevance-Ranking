import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { FEATURES } from "@/lib/search/features";

import { FilterBar, FILTERS } from "./FilterBar";

// The filters: open now (decision F.36), then one per feature (F.30).

const html = (node: React.ReactNode) => renderToStaticMarkup(<>{node}</>).replace(/&amp;/g, "&");
const text = (out: string) => out.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
const NONE = { has: [], open: false };
const bar = (over: Partial<React.ComponentProps<typeof FilterBar>> = {}) =>
  html(<FilterBar q="quiet cafe" on={NONE} formId="f" {...over} />);
const links = (out: string) => [...out.matchAll(/<a [^>]*href="([^"]+)"[^>]*>(.*?)<\/a>/g)].map((m) => [text(m[2]), m[1]]);

describe("FilterBar", () => {
  it("has open now, then every feature once", () => {
    expect([...FILTERS].sort()).toEqual([...FEATURES].sort());
    expect(text(bar())).toBe(
      "Filters Open now Outdoor seating Takeout Delivery Wheelchair access Wifi Vegetarian options Vegan options Gluten-free options",
    );
    expect(bar()).toMatch(/<div role="group" aria-labelledby="filters"/);
  });

  it("each is a plain link that puts its filter on, back on page 1", () => {
    const [open, first, ...rest] = links(bar({ city: "boston" }));
    expect(open).toEqual(["Open now", "/search?q=quiet+cafe&city=boston&open=now"]);
    expect(first).toEqual(["Outdoor seating", "/search?q=quiet+cafe&city=boston&has=outdoor_seating"]);
    expect(rest).toHaveLength(7);
  });

  it("one that is on says so and takes itself off, and the others add to it", () => {
    const out = bar({ on: { has: ["wifi"], open: false } });
    expect(out).toMatch(/<a [^>]*aria-label="Wifi, on"[^>]*href="\/search\?q=quiet\+cafe"/);
    expect(links(out)).toContainEqual(["Takeout", "/search?q=quiet+cafe&has=takeout%2Cwifi"]);
    expect(out.match(/, on"/g)).toHaveLength(1);
    expect(text(out)).not.toContain("Clear filters"); // the one button does it
  });

  it("two or more can be cleared at once", () => {
    for (const on of [{ has: ["vegan", "wifi"], open: false }, { has: ["wifi"], open: true }]) {
      expect(links(bar({ on }))).toContainEqual(["Clear filters", "/search?q=quiet+cafe"]);
    }
    expect(text(bar({ on: { has: [], open: true } }))).not.toContain("Clear filters");
  });

  it("open now goes with the features, each keeping the other", () => {
    const out = bar({ on: { has: ["wifi"], open: true } });
    expect(out).toMatch(/<a [^>]*aria-label="Open now, on"[^>]*href="\/search\?q=quiet\+cafe&has=wifi"/);
    expect(out).toMatch(/<a [^>]*aria-label="Wifi, on"[^>]*href="\/search\?q=quiet\+cafe&open=now"/);
    expect(links(out)).toContainEqual(["Takeout", "/search?q=quiet+cafe&has=takeout%2Cwifi&open=now"]);
  });

  it("says what open now leaves out, and that a holiday's hours may differ", () => {
    const on = { has: [], open: true };
    const note = "Only places listed as open right now. Most places have no hours listed, so some open places are missing here.";
    expect(text(bar({ on }))).toContain(note);
    expect(text(bar({ on }))).not.toContain("holiday");
    expect(text(bar({ on, holiday: true }))).toContain(`${note} Today is a holiday, so hours may differ.`);
    expect(text(bar({ holiday: true }))).not.toContain("holiday");
    expect(text(bar({ on }))).not.toContain("doesn");
  });

  it("says that places without the feature listed are hidden, only while a filter is on", () => {
    const note = "OpenStreetMap doesn't list features for every place, so some places that fit may be hidden.";
    expect(text(bar({ on: { has: ["wifi"], open: false } })).replace(/&#x27;/g, "'")).toContain(note);
    expect(text(bar())).not.toContain("OpenStreetMap");
  });

  it("goes along with a new search from the box: a hidden field of the search form", () => {
    const out = bar({ on: { has: ["vegan", "wifi"], open: true }, formId: "/search?q=x" });
    expect(out).toContain('<input type="hidden" form="/search?q=x" name="has" value="vegan,wifi"/>');
    expect(out).toContain('<input type="hidden" form="/search?q=x" name="open" value="now"/>');
    // In the order a link writes them, so the same search has the same address either way.
    expect(out.indexOf('name="has"')).toBeLessThan(out.indexOf('name="open"'));
    expect(bar({ on: { has: [], open: true } }).match(/<input/g)).toHaveLength(1);
    expect(bar()).not.toContain("<input");
  });

  it("filters results already on the page with buttons, which a location search needs", () => {
    const out = bar({ on: { has: ["wifi"], open: false }, onChange: () => {} });
    expect(links(out)).toEqual([]);
    expect(out).toMatch(/<button type="button" aria-pressed="true"[^>]*>.*?Wifi<\/button>/);
    expect(out.match(/aria-pressed="false"/g)).toHaveLength(8);
  });
});
