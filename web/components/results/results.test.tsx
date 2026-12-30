import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import type { SiteSearch } from "@/lib/site/data";
import type { Scoring } from "@/lib/search/types";
import { sitePlacePath } from "@/lib/site/paths";

import { HintLines } from "./HintLines";
import { NearStation } from "./NearStation";
import { Pager } from "./Pager";
import { ResultCard } from "./ResultCard";
import { SearchStates } from "./SearchStates";
import { StatusLine } from "./StatusLine";

type Result = SiteSearch["results"][number];

const RESULT: Result = {
  placeId: 1,
  score: 0.8,
  scoreParts: { relevance: 0.8, distance: 0, rating: 0, attributes: 0 },
  evidence: [
    {
      chunkId: 10,
      text: "Boston Kitchen Pizza. Pizza restaurant. Takeout, delivery.",
      highlights: [
        [15, 20],
        [22, 27],
        [40, 47],
      ],
      attribution: null,
    },
  ],
  key: "wikivoyage:Boston/Charlestown#Sorelle Bakery and Café",
  name: "Boston Kitchen Pizza",
  categories: ["pizza_restaurant", "restaurant", "pizza"],
  address: "1 Stuart St, Boston",
  lat: 42.35,
  lon: -71.06,
  attributes: ["delivery", "takeout", "wifi"],
  missing: {},
  hours: null,
  sources: ["osm", "overture"],
  voteToken: null,
};

// A search with a location that asks for features: every part counts (decision F.24).
const SCORING: Scoring = { max: 1.4, distance: true, features: true };

function res(overrides: Partial<SiteSearch> = {}): SiteSearch {
  return {
    query: "pizza with takeout",
    parsed: { matchText: "pizza", city: "boston", area: null, station: null, attributes: ["takeout"], nearMe: false },
    filters: [],
    openAt: null,
    prefer: null,
    scoring: { max: 1.15, distance: false, features: true },
    results: [RESULT],
    total: 100,
    hints: [],
    indexVersion: 6,
    embedModel: "minilm",
    dataAsOf: { osm: "2026-12-08" },
    supportedCities: [{ slug: "boston", name: "Boston" }],
    ...overrides,
  };
}

const html = (node: React.ReactNode) => renderToStaticMarkup(<>{node}</>);

it("a result whose hours are known has the open or closed line, and another has none (decision F.35)", () => {
  const card = (hours: Result["hours"]) =>
    html(<ResultCard scoring={SCORING} result={{ ...RESULT, hours }} rank={1} asked={[]} q="pizza" />);
  expect(card([[0, 10080]])).toContain("Hours are on this place&#x27;s page.");
  expect(card(null)).not.toContain("Hours are");
});

describe("ResultCard relevance (decision F.24)", () => {
  const scored = { ...RESULT, score: 1.288, scoreParts: { relevance: 0.888, distance: 1, rating: 0, attributes: 0.5 } };

  it("shows Relevance as a whole number out of 100", () => {
    const out = html(<ResultCard scoring={SCORING} result={scored} rank={1} asked={[]} q="pizza" />);
    expect(out).toContain("Relevance 92 / 100");
  });

  it("lists only the parts that count in the search", () => {
    const all = html(<ResultCard scoring={SCORING} result={scored} rank={1} asked={[]} q="pizza" />);
    expect(all).toMatch(/Description match 89<\/li>/);
    expect(all).toMatch(/Distance 100<\/li>/);
    expect(all).toMatch(/Features 50<\/li>/);
    const noFeatures = html(
      <ResultCard scoring={{ ...SCORING, max: 1.25, features: false }} result={scored} rank={1} asked={[]} q="pizza" />,
    );
    expect(noFeatures).toContain("Distance 100");
    expect(noFeatures).not.toContain("Features");
  });

  it("with only the description counting, says so in words and lists no parts", () => {
    const only = { ...RESULT, score: 0.857, scoreParts: { relevance: 0.857, distance: 0, rating: 0, attributes: 0 } };
    const out = html(
      <ResultCard scoring={{ max: 1, distance: false, features: false }} result={only} rank={1} asked={[]} q="pizza" />,
    );
    expect(out.replace(/<[^>]+>/g, "")).toContain("Relevance 86 / 100, from how well the description matches");
    expect(out).not.toContain("Distance");
    expect(out).not.toContain("Description match");
  });

  it("links to what the score means", () => {
    const out = html(<ResultCard scoring={SCORING} result={scored} rank={1} asked={[]} q="pizza" />);
    expect(out).toMatch(/<a[^>]*href="\/how-it-works#relevance-score"[^>]*>What this score means<\/a>/);
  });
});

describe("ResultCard rating (decision F.25)", () => {
  const text = (out: string) => out.replace(/<[^>]+>/g, "");

  it("shows the place's visitor rating summary", () => {
    const out = html(
      <ResultCard scoring={SCORING} rating={{ count: 12, average: 4.25 }} result={RESULT} rank={1} asked={[]} q="pizza" />,
    );
    expect(text(out)).toContain("4.3 out of 5 from 12 ratings by bostonbites visitors");
  });

  it("says when nobody has rated the place yet", () => {
    const out = html(
      <ResultCard scoring={SCORING} rating={{ count: 0, average: null }} result={RESULT} rank={1} asked={[]} q="pizza" />,
    );
    expect(text(out)).toContain("No ratings yet");
    expect(text(out)).not.toContain("0.0");
  });

  it("shows no rating line when the ratings couldn't be read", () => {
    const out = html(<ResultCard scoring={SCORING} rating={null} result={RESULT} rank={1} asked={[]} q="pizza" />);
    expect(text(out)).not.toMatch(/rating|out of 5/i);
  });
});

describe("ResultCard: what's missing (decision F.28)", () => {
  const chips = (missing: Record<string, "no" | "limited" | "unknown">, asked: string[]) => {
    const result = { ...RESULT, attributes: ["takeout"], missing };
    const out = html(<ResultCard scoring={SCORING} result={result} rank={1} asked={asked} q="pizza" />);
    const list = out.slice(out.indexOf('aria-label="Attributes"'));
    return [...list.slice(0, list.indexOf("</ul>")).matchAll(/<li([^>]*)>(.*?)<\/li>/g)].map((m) => [
      m[2].replace(/<[^>]+>/g, ""),
      /data-missing="true"/.test(m[1]),
    ]);
  };

  it("shows what the place has of what was asked, then what it lacks, in words", () => {
    const asked = ["outdoor_seating", "takeout", "wheelchair", "wifi"];
    expect(chips({ outdoor_seating: "no", wheelchair: "limited", wifi: "unknown" }, asked)).toEqual([
      ["Takeout, as you asked", false],
      ["No outdoor seating", true],
      ["Limited wheelchair access", true],
      ["Wifi not listed", true],
    ]);
  });

  it("takes an answer from before this field, as an open tab may get during a rollback", () => {
    const old: Partial<typeof RESULT> = { ...RESULT };
    delete old.missing;
    const out = html(<ResultCard scoring={SCORING} result={old as typeof RESULT} rank={1} asked={["wifi"]} q="x" />);
    expect(out).toContain("Wifi");
  });

  it("adds nothing when the search asked for no feature", () => {
    expect(chips({}, [])).toEqual([["Takeout", false]]);
  });

  it("shows what's missing even when the place lists nothing at all", () => {
    const result = { ...RESULT, attributes: [], missing: { wifi: "unknown" as const } };
    const out = html(<ResultCard scoring={SCORING} result={result} rank={1} asked={["wifi"]} q="pizza" />);
    expect(out).toContain("Wifi not listed");
  });
});

describe("ResultCard saving (decision F.26)", () => {
  it('has "Want to try" and "Been" for the place', () => {
    const out = html(<ResultCard scoring={SCORING} result={RESULT} rank={1} asked={[]} q="pizza" />);
    expect(out).toContain(`aria-label="Want to try: ${RESULT.name}"`);
    expect(out).toContain(`aria-label="Been: ${RESULT.name}"`);
  });
});

describe("ResultCard", () => {
  it("is tinted with its kind's color (decision F.22)", () => {
    const out = html(<ResultCard scoring={SCORING} result={RESULT} rank={1} asked={[]} q="pizza" />);
    expect(out).toMatch(/<article[^>]*data-kind-color="pizza"/);
    expect(out).toMatch(/<article[^>]*class="[^"]*kind-card/);
  });

  it("shows a picture tile, the kind and a Google Maps link (decision F.20)", () => {
    const out = html(<ResultCard scoring={SCORING} result={RESULT} rank={1} asked={[]} q="pizza" />);
    // The tile is decoration: its kind is in words right beside it.
    expect(out).toMatch(/<div[^>]*data-kind-color="pizza"[^>]*aria-hidden="true"/);
    expect(out).toContain(">Pizza<");
    const link = out.match(/<a [^>]*href="https:\/\/www.google.com\/maps\/search\/[^"]*"[^>]*>[\s\S]*?<\/a>/)?.[0] ?? "";
    expect(link).toContain("query=Boston+Kitchen+Pizza%2C+1+Stuart+St%2C+Boston");
    expect(link).toContain('target="_blank"');
    expect(link).toContain('rel="noopener noreferrer"');
    expect(link).toContain("See on Google Maps");
    expect(link).toContain("opens in a new tab");
  });

  it("shows name link, categories, address, chips, evidence marks and sources", () => {
    const out = html(<ResultCard scoring={SCORING} result={RESULT} rank={1} asked={["takeout"]} q="pizza with takeout" />);
    expect(out).toContain(`href="${sitePlacePath(RESULT.key).replace(/&/g, "&amp;")}"`);
    expect(out).toContain("Boston Kitchen Pizza");
    expect(out).toContain("Pizza restaurant, restaurant, pizza");
    expect(out).toContain("1 Stuart St, Boston");
    expect(out.match(/<mark class="match">/g)).toHaveLength(3);
    expect(out).toContain("OpenStreetMap");
    expect(out).toContain("Overture Maps Places");
    // The attribute the query asked for comes first and is marked as matched.
    expect(out.indexOf("Takeout")).toBeLessThan(out.indexOf("Delivery"));
    expect(out).toMatch(/data-asked="true"[^>]*>[^<]*Takeout/);
  });

  it("shows distance only when present", () => {
    expect(html(<ResultCard scoring={SCORING} result={RESULT} rank={1} asked={[]} q="pizza" />)).not.toContain(" km");
    const near = { ...RESULT, distanceKm: 2.44 };
    expect(html(<ResultCard scoring={SCORING} result={near} rank={1} asked={[]} q="pizza" />)).toContain("2.4 km");
  });

  it("says which T stop the distance is from", () => {
    const near = { ...RESULT, distanceKm: 0.16 };
    const card = (from?: string) =>
      html(<ResultCard scoring={SCORING} result={near} rank={1} asked={[]} q="pizza" from={from} />);
    expect(card("Park Street")).toContain("1 Stuart St, Boston, 150 m from Park Street");
    expect(card()).toContain("1 Stuart St, Boston, 150 m away");
  });

  it("shows Wikivoyage credit when the snippet has attribution", () => {
    const credited: Result = {
      ...RESULT,
      evidence: [
        {
          ...RESULT.evidence[0],
          attribution: {
            sourceId: "wikivoyage",
            url: "https://en.wikivoyage.org/wiki/Boston/Charlestown",
            license: "CC BY-SA 4.0",
            licenseUrl: "https://creativecommons.org/licenses/by-sa/4.0/",
          },
        },
      ],
    };
    const out = html(<ResultCard scoring={SCORING} result={credited} rank={1} asked={[]} q="pizza" />);
    expect(out).toContain('href="https://en.wikivoyage.org/wiki/Boston/Charlestown"');
    expect(out).toContain("CC BY-SA 4.0");
  });

  it("wraps long names and text instead of overflowing", () => {
    const long = { ...RESULT, name: "Pizza".repeat(24) };
    const out = html(<ResultCard scoring={SCORING} result={long} rank={1} asked={[]} q="pizza" />);
    expect(out).toContain("break-words");
    expect(out).not.toContain("nowrap");
  });
});

describe("Pager", () => {
  it("marks the current page and has no next link on the last page", () => {
    const out = html(<Pager q="pizza" city="boston" page={5} pages={5} />);
    expect(out).toMatch(/<nav [^>]*aria-label="Pages"/);
    expect(out).toMatch(/aria-current="page"[^>]*>5</);
    expect(out).toContain('href="/search?q=pizza&amp;city=boston&amp;page=4"');
    expect(out).not.toContain("Next page");
  });

  it("keeps open now from page to page (decision F.36)", () => {
    expect(html(<Pager q="pizza" open page={1} pages={2} />)).toContain("open=now&amp;page=2");
  });

  it("keeps the filters from page to page (decision F.30)", () => {
    const out = html(<Pager q="cafe" has={["wifi"]} page={2} pages={3} />);
    expect(out).toContain('href="/search?q=cafe&amp;has=wifi"');
    expect(out).toContain('href="/search?q=cafe&amp;has=wifi&amp;page=3"');
  });

  it("has no previous link on page 1, and renders nothing for one page", () => {
    expect(html(<Pager q="pizza" page={1} pages={3} />)).not.toContain("Previous page");
    expect(html(<Pager q="pizza" page={1} pages={1} />)).toBe("");
  });
});

describe("StatusLine", () => {
  it("says page X of Y, never a match count", () => {
    const out = html(<StatusLine state={{ kind: "results", res: res(), page: 2, pages: 5 }} />);
    expect(out).toContain("Page 2 of 5");
    expect(out).toContain("pizza with takeout");
    expect(out).not.toContain("100");
  });

  it("says when only places open now are kept (decision F.36)", () => {
    const status = (over: Partial<SiteSearch>) =>
      html(<StatusLine state={{ kind: "results", res: res(over), page: 1, pages: 2 }} />);
    // The time, since the line is still there when the hour has passed.
    expect(status({ openAt: 720 })).toContain("only places listed as open at noon");
    expect(status({ openAt: 1440 + 1410, filters: ["wifi"] })).toContain("only places listed as open at 11:30 PM with wifi");
    expect(status({})).not.toContain("only places");
  });

  it("names the filters on (decision F.30)", () => {
    const filtered = res({ filters: ["outdoor_seating", "wifi"] });
    expect(html(<StatusLine state={{ kind: "results", res: filtered, page: 1, pages: 2 }} />)).toContain(
      "Page 1 of 2 for “pizza with takeout”, only places listed with outdoor seating and wifi",
    );
  });

  it("is not itself a live region: the layout's announcer reads it out (it is there before the page changes)", () => {
    const out = html(<StatusLine state={{ kind: "results", res: res(), page: 2, pages: 5 }} />);
    expect(out).not.toContain('role="status"');
    expect(out).not.toContain("aria-live");
  });

  it("announces the other states", () => {
    expect(html(<StatusLine state={{ kind: "resting" }} />)).toContain("Search is resting");
    expect(html(<StatusLine state={{ kind: "invalid", message: "page must be a whole number" }} />)).toContain(
      "page must be a whole number",
    );
    const notice = res({ results: [], notice: { code: "no_matches", message: "Nothing matched." } });
    expect(html(<StatusLine state={{ kind: "notice", res: notice }} />)).toContain("Nothing matched.");
  });
});

describe("SearchStates", () => {
  it("not covered: lists the supported cities and the API's message", () => {
    const notice = res({
      results: [],
      notice: { code: "city_not_covered", message: '"providence" isn\'t covered yet. Search covers the Boston area.' },
    });
    const out = html(<SearchStates state={{ kind: "notice", res: notice }} />);
    expect(out).toContain("isn&#x27;t covered yet");
    expect(out).toContain("Boston");
    expect(out).toMatch(/<h2[^>]*>/);
  });

  it("no matches: shows the API's message and suggests fewer words", () => {
    const notice = res({ results: [], notice: { code: "no_matches", message: "Nothing matched pizza." } });
    const out = html(<SearchStates state={{ kind: "notice", res: notice }} />);
    expect(out).toContain("Nothing matched pizza.");
    expect(out).toContain("fewer words");
  });

  it("no matches with filters on: the message says to take one off, not to use fewer words", () => {
    const message = "Nothing listed with wifi matched. Take off a filter, or try other words.";
    const notice = res({ results: [], filters: ["wifi"], notice: { code: "no_matches", message } });
    const out = html(<SearchStates state={{ kind: "notice", res: notice }} />);
    expect(out).toContain(message);
    expect(out).not.toContain("fewer words");
  });

  it("no matches among places open now says the same (decision F.36)", () => {
    const message = "Nothing listed as open at noon matched. Take off a filter, or try other words.";
    const notice = res({ results: [], openAt: 720, notice: { code: "no_matches", message } });
    const out = html(<SearchStates state={{ kind: "notice", res: notice }} />);
    expect(out).toContain(message);
    expect(out).not.toContain("fewer words");
  });

  it("no matches in an answer from before filters, after a rollback, still renders", () => {
    const old = res({ results: [], notice: { code: "no_matches", message: "Nothing matched." } });
    delete (old as Partial<SiteSearch>).filters;
    expect(html(<SearchStates state={{ kind: "notice", res: old }} />)).toContain("fewer words");
    expect(html(<StatusLine state={{ kind: "results", res: old, page: 1, pages: 1 }} />)).toContain("Page 1 of 1");
  });

  it("resting: says search is resting and to try again shortly", () => {
    const out = html(<SearchStates state={{ kind: "resting" }} />);
    expect(out).toContain("Search is resting");
    expect(out).toContain("Try again");
  });

  it("invalid: shows the message", () => {
    const out = html(<SearchStates state={{ kind: "invalid", message: "There is no page 9 for this search." }} />);
    expect(out).toContain("There is no page 9 for this search.");
  });

  it("results and blank render nothing here", () => {
    expect(html(<SearchStates state={{ kind: "blank" }} />)).toBe("");
    expect(html(<SearchStates state={{ kind: "results", res: res(), page: 1, pages: 1 }} />)).toBe("");
  });
});

describe("HintLines", () => {
  it("explains each hint in plain words", () => {
    const hints = ["loose_matches", "lexical_only", "location_needed", "location_outside_city"] as const;
    const out = html(<HintLines res={res({ hints: [...hints] })} />);
    // Full-text found none of the words in any of them; with filters on that is common.
    expect(out).toContain("None of these listings mention your words. They are the closest in meaning.");
    expect(out).toContain("Showing keyword matches only right now.");
    expect(out).toContain("Share your location or name an area to sort by distance.");
    // The API's own words (docs/API.md): outside every covered city, so the default city was searched.
    expect(out).toContain("Your location is outside every city search covers, so this searched Boston.");
  });

  it("renders nothing without hints", () => {
    expect(html(<HintLines res={res()} />)).toBe("");
  });
});

describe("NearStation", () => {
  const station = {
    name: "Park Street",
    lines: [
      { name: "Red Line", color: "#DA291C" },
      { name: "Green Line", color: "#00843D" },
    ],
  };

  it("names the T stop the search is around and its lines, with their colors as decoration", () => {
    const out = html(<NearStation station={station} />);
    expect(out.replace(/<[^>]+>/g, "")).toBe("Around Park Street:Red LineGreen Line");
    expect(out).toContain('fill="#DA291C"');
    expect(out.match(/<svg[^>]*aria-hidden="true"/g)).toHaveLength(2);
  });

  it("adds nothing to a search that names none, or to an answer from before there were any", () => {
    expect(html(<NearStation station={null} />)).toBe("");
    expect(html(<NearStation station={undefined} />)).toBe("");
  });
});
