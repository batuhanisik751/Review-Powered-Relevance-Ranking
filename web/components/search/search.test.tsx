import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { ResultCard } from "@/components/results/ResultCard";
import type { SiteSearch } from "@/lib/site/data";
import { SITE_CITIES } from "@/lib/site/cities";
import { EXAMPLES } from "@/lib/site/examples";

import { Examples } from "./Examples";
import { type FormCity, SearchForm } from "./SearchForm";

const BOSTON: FormCity = {
  slug: "boston",
  name: "Boston",
  coverage: "the Boston area: Boston and parts of the towns around it",
};
const CAMBRIDGE: FormCity = { ...BOSTON, slug: "cambridge", name: "Cambridge" };

const html = (node: React.ReactNode) => renderToStaticMarkup(<>{node}</>);

describe("SearchForm", () => {
  it("is a GET form to /search that works without scripts", () => {
    const out = html(<SearchForm cities={[BOSTON]} />);
    expect(out).toMatch(/<form[^>]*action="\/search"/);
    expect(out).not.toMatch(/method="post"/i);
    expect(out).toMatch(/<label[^>]*for="q"/);
    expect(out).toMatch(/<input[^>]*name="q"[^>]*>/);
    expect(out).toMatch(/maxLength="200"|maxlength="200"/);
    expect(out).toContain("required");
    expect(out).toMatch(/<button[^>]*type="submit"/);
  });

  it("has a submit button reading Search and an empty polite status for the pending search", () => {
    const out = html(<SearchForm cities={[BOSTON]} />);
    expect(out).toMatch(/<button[^>]*type="submit"[^>]*>Search<\/button>/);
    // While a scripted search runs, the button reads "Searching…" and this region says so.
    expect(out).toMatch(/<p[^>]*role="status"[^>]*aria-live="polite"[^>]*class="sr-only"[^>]*><\/p>/);
  });

  it("keeps the query in the input", () => {
    const out = html(<SearchForm q={'pizza "with" takeout'} cities={[BOSTON]} />);
    expect(out).toContain('value="pizza &quot;with&quot; takeout"');
  });

  it("one city renders its coverage line, not a select", () => {
    const out = html(<SearchForm cities={[BOSTON]} />);
    expect(out).toContain("the Boston area: Boston and parts of the towns around it");
    expect(out).not.toContain("<select");
  });

  it("more than one city renders a labelled select with the chosen city", () => {
    const out = html(<SearchForm city="cambridge" cities={[BOSTON, CAMBRIDGE]} />);
    expect(out).toMatch(/<select[^>]*name="city"/);
    expect(out).toMatch(/<option value="cambridge" selected="">Cambridge<\/option>/);
  });

  it("no cities still renders the form", () => {
    const out = html(<SearchForm q="pizza" cities={null} />);
    expect(out).toMatch(/<form[^>]*action="\/search"/);
    expect(out).toContain('value="pizza"');
    expect(out).not.toContain("<select");
  });
});

describe("home", () => {
  it("the site's cities are config/cities.json's", () => {
    expect(SITE_CITIES.map((c) => c.slug)).toEqual(["boston"]);
    expect(SITE_CITIES[0].coverage).toContain("Boston");
  });

  it("has 6 examples", () => {
    expect(EXAMPLES).toHaveLength(6);
    expect(new Set(EXAMPLES).size).toBe(6);
  });

  it("home lists the 6 examples as /search links", () => {
    const out = html(<Examples />);
    for (const q of EXAMPLES) {
      expect(out).toContain(`href="/search?${new URLSearchParams({ q })}"`);
      expect(out).toContain(`>${q}</a>`);
    }
  });
});

describe("long input", () => {
  it("a 200-character query and a 120-character name render without fixed widths", () => {
    const q = "dumplings ".repeat(20).slice(0, 200);
    const form = html(<SearchForm q={q} cities={[BOSTON]} />);
    expect(form).not.toContain("nowrap");
    expect(form).not.toMatch(/\bw-\[\d+px\]/);
    expect(form).toMatch(/<input[^>]*class="[^"]*min-w-0/);

    const result: SiteSearch["results"][number] = {
      placeId: 1,
      score: 1,
      scoreParts: { relevance: 1, distance: 0, rating: 0, attributes: 0 },
      evidence: [{ chunkId: 1, text: "x".repeat(300), highlights: [], attribution: null }],
      key: "osm:node/1",
      name: "N".repeat(120),
      categories: ["restaurant"],
      address: "A".repeat(150),
      lat: 42.36,
      lon: -71.06,
      attributes: [],
      sources: ["osm"],
      voteToken: null,
    };
    const card = html(<ResultCard result={result} rank={1} asked={[]} q="pizza" />);
    expect(card).not.toContain("nowrap");
    expect(card.match(/break-words/g)!.length).toBeGreaterThanOrEqual(3);
  });
});
