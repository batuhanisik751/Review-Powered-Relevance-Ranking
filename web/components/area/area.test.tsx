import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

// next/form and next/link need Next's router, which only runs inside the app.
vi.mock("next/form", () => ({ default: (p: Record<string, unknown>) => <form {...(({ prefetch, ...rest }) => (void prefetch, rest))(p)} /> }));

import { PlaceDetails } from "@/components/place/PlaceDetails";
import type { Week } from "@/lib/hours";
import type { AreaState } from "@/lib/site/area-data";
import { areaBySlug, AREAS, listTitle } from "@/lib/site/areas";

import { AreaGuide } from "./AreaGuide";
import { AreaIndex } from "./AreaIndex";
import { AreaLinks } from "./AreaLinks";
import { AreaListing } from "./AreaListing";
import { AreaResting } from "./AreaResting";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

const html = (node: React.ReactNode) => renderToStaticMarkup(<>{node}</>);
const text = (out: string) => out.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ");

const NORTH_END = areaBySlug("north-end")!;
const card = (n: number) => ({ key: `overture:${n}`, name: `Place ${n}`, categories: ["bakery"], address: `${n} Salem St` });
const snippet = (n: number) => ({
  chunkId: n,
  text: `Words on ${n}.`,
  highlights: [] as [number, number][],
  attribution: {
    sourceId: "wikivoyage",
    url: "https://en.wikivoyage.org/wiki/Boston/North_End",
    license: "CC BY-SA 4.0",
    licenseUrl: "https://creativecommons.org/licenses/by-sa/4.0/",
  },
});
const GUIDE: Extract<AreaState, { kind: "area" }> = {
  kind: "area",
  total: 178,
  lists: [
    { slug: "restaurants", count: 130 },
    { slug: "cafes", count: 1 },
    { slug: "travel-guide", count: 19 },
  ],
  start: [1, 2].map((n) => ({ place: card(n), snippet: snippet(n), hours: null, lat: 42.364, lon: -71.055 })),
  dots: { sweets: [[-71.055, 42.364]] },
};

describe("a neighborhood's page", () => {
  const out = html(<AreaGuide area={NORTH_END} state={GUIDE} />);

  it("says where it is and how many places it has", () => {
    expect(out).toMatch(/<h1[^>]*>North End<\/h1>/);
    expect(text(out)).toContain("178 places to eat and drink in this part of Boston.");
    expect(out).toContain('href="/neighborhoods"');
  });

  it("searches this neighborhood, without scripts too", () => {
    expect(out).toMatch(/<form[^>]*action="\/neighborhoods\/north-end\/find"/);
    expect(text(out)).toContain("Search the North End, in plain words");
    expect(out).not.toContain("Search covers");
  });

  it("starts with the travel guide's places, numbered as on the map, credited, with a warning", () => {
    expect(out).toMatch(/<h2[^>]*>Start here<\/h2>/);
    expect(out.match(/id="start-\d"/g)).toEqual(['id="start-1"', 'id="start-2"']);
    expect(text(out)).toContain("Words on 1.");
    expect(out.match(/line-clamp-4/g)).toHaveLength(2);
    expect(out).toContain("https://en.wikivoyage.org/wiki/Boston/North_End");
    expect(text(out)).toContain("check that a place is still open");
    expect(out).toContain('href="/neighborhoods/north-end/travel-guide"');
    expect(text(out)).toContain("See all 19");
  });

  it("links each kind it has to its list, with the number of places", () => {
    expect(out).toMatch(/href="\/neighborhoods\/north-end\/restaurants"/);
    expect(text(out)).toMatch(/Restaurants 130 places/);
    expect(text(out)).toMatch(/Cafés 1 place(?!s)/);
    expect(out).not.toContain("/neighborhoods/north-end/bars");
    // The travel guide's list is linked under "Start here", not as a kind.
    expect(out.match(/north-end\/travel-guide/g)).toHaveLength(1);
  });

  it("doesn't link the travel guide's list when the page shows all of it", () => {
    const all = { ...GUIDE, lists: [{ slug: "restaurants", count: 5 }, { slug: "travel-guide", count: 2 }] };
    expect(html(<AreaGuide area={NORTH_END} state={all} />)).not.toContain("travel-guide");
  });

  it("of a town the site covers in part says so, and has no travel guide", () => {
    const newton = areaBySlug("newton")!;
    const state = { ...GUIDE, lists: [{ slug: "bars", count: 3 }], start: [] };
    const town = html(<AreaGuide area={newton} state={state} />);
    expect(text(town)).toContain("The site covers only part of Newton, so some of its places may be missing.");
    expect(text(town)).not.toContain("Start here");
    expect(text(town)).not.toContain("part of Boston");
    expect(text(html(<AreaGuide area={areaBySlug("brookline")!} state={state} />))).not.toContain("covers only part");
  });

  it("with no place left says so, without a map or lists", () => {
    const none = html(<AreaGuide area={NORTH_END} state={{ kind: "area", total: 0, lists: [], start: [], dots: {} }} />);
    expect(text(none)).toContain("The site has no places here right now.");
    expect(none).not.toContain("Browse by kind");
    expect(none).not.toContain("noscript:hidden");
  });
});

describe("a neighborhood's list", () => {
  const always: Week = [[0, 10080]];
  const places = [51, 52].map((n) => ({ place: card(n), snippet: null, hours: n === 51 ? always : null }));
  const state = { kind: "list" as const, total: 120, page: 2, pages: 3, places };

  it("has a line for open or closed on places whose hours are known (decision F.35)", () => {
    const out = html(<AreaListing area={NORTH_END} list="bakeries" state={state} />);
    expect(text(out).match(/Hours are on this place's page/g)).toHaveLength(1);
  });

  it("has a title in words, its places and links to its pages", () => {
    const out = html(<AreaListing area={NORTH_END} list="bakeries" state={state} />);
    expect(out).toMatch(/<h1[^>]*>Bakeries in the North End<\/h1>/);
    expect(text(out)).toContain("120 places, A to Z. Page 2 of 3.");
    expect(out).toContain('start="51"');
    expect(out.match(/<h2/g)).toHaveLength(2); // each place's name, right under the title
    expect(out).toContain('href="/neighborhoods/north-end/bakeries"'); // page 1
    expect(out).toContain('href="/neighborhoods/north-end/bakeries/3"');
    expect(out).toContain('href="/neighborhoods/north-end"');
  });

  it("of a town the site covers in part says so, for visitors who land here first", () => {
    const out = (slug: string) => text(html(<AreaListing area={areaBySlug(slug)!} list="bakeries" state={state} />));
    expect(out("newton")).toContain("The site covers only part of Newton, so some of its places may be missing.");
    expect(out("brookline")).not.toContain("covers only part");
    expect(out("north-end")).not.toContain("covers only part");
  });

  it("shows the travel guide's words with their credit and the warning", () => {
    const guide = { ...state, page: 1, pages: 1, total: 1, places: [{ place: card(1), snippet: snippet(1), hours: null }] };
    const out = html(<AreaListing area={NORTH_END} list="travel-guide" state={guide} />);
    expect(out).toMatch(/<h1[^>]*>The North End in the travel guide<\/h1>/);
    expect(text(out)).toContain("1 place, A to Z.");
    expect(text(out)).toContain("Words on 1.");
    expect(text(out)).toContain("check that a place is still open");
    expect(out).toContain("CC BY-SA 4.0");
  });
});

describe("list titles", () => {
  it("read as people say them", () => {
    expect(listTitle(NORTH_END, "cafes")).toBe("Cafés in the North End");
    expect(listTitle(areaBySlug("cambridge")!, "fast-food")).toBe("Fast food in Cambridge");
    expect(listTitle(areaBySlug("back-bay")!, "travel-guide")).toBe("Back Bay in the travel guide");
  });
});

describe("the list of neighborhoods and towns", () => {
  it("links all 42, A to Z in two groups, with how many places each has", () => {
    const out = html(<AreaIndex counts={{ "north-end": 178, "bay-village": 1 }} />);
    const links = [...out.matchAll(/href="\/neighborhoods\/([a-z-]+)"/g)].map((m) => m[1]);
    expect(links).toHaveLength(42);
    expect(links.slice(0, 3)).toEqual(["allston", "back-bay", "bay-village"]);
    expect(links.slice(25, 27)).toEqual(["belmont", "braintree"]);
    expect(text(out)).toMatch(/North End 178 places/);
    expect(text(out)).toMatch(/Bay Village 1 place(?!s)/);
  });

  it("says that the numbers of most cities and towns leave places out", () => {
    const out = text(html(<AreaIndex counts={{}} />));
    expect(out).toMatch(/Cities and towns around Boston The site covers only part of most of these/);
    const towns = AREAS.filter((a) => a.kind === "town");
    expect(towns.filter((a) => a.partial).length).toBeGreaterThan(towns.length / 2);
  });

  it("has them without numbers while the database rests", () => {
    const out = html(<AreaIndex counts={null} />);
    expect(out.match(/href="\/neighborhoods\/[a-z-]+"/g)).toHaveLength(42);
    expect(text(out)).not.toMatch(/\d+ place/);
  });
});

describe("the home page's neighborhoods", () => {
  it("are ten that have a page, by name, and a link to them all", () => {
    const links = [...html(<AreaLinks />).matchAll(/href="(\/neighborhoods[^"]*)"[^>]*>([^<]*)/g)].map((m) => m[1] + m[2]);
    expect(links).toHaveLength(11);
    expect(links).toContain("/neighborhoods/north-endNorth End");
    for (const l of links) expect(l, "has a name").toMatch(/[A-Z]/);
    expect(links.at(-1)).toBe("/neighborhoodsAll neighborhoods and towns");
  });
});

describe("while the database rests", () => {
  it("the page has its own heading and says to try again", () => {
    const out = html(<AreaResting title="North End" />);
    expect(out).toMatch(/<h1[^>]*>North End<\/h1>/);
    expect(text(out)).toContain("Try again in a moment.");
  });
});

describe("a place's page", () => {
  const place = {
    ...card(1), city: null, region: null, country: null, attributes: {}, rating: null, ratingCount: null, website: null,
    phone: null, hours: null, openingHours: null, dataAsOf: "2026-12-01", osm: null, sources: [], evidence: [], indexVersion: 1,
  };

  it("links the neighborhood or town it is in", () => {
    const inside = html(<PlaceDetails place={{ ...place, lat: 42.3645, lon: -71.0555 }} />);
    expect(inside).toContain('href="/neighborhoods/north-end"');
    expect(text(inside)).toMatch(/Neighborhood: North End/);
    expect(text(html(<PlaceDetails place={{ ...place, lat: 42.3736, lon: -71.1189 }} />))).toMatch(/City or town: Cambridge/);
  });

  it("says which T stop is nearest, how far it is and its lines", () => {
    const at = (lat: number, lon: number) => text(html(<PlaceDetails place={{ ...place, lat, lon }} />));
    expect(at(42.3563, -71.063)).toMatch(/Nearest T stop: Park Street , 50 m Red Line Green Line/);
    const roslindale = at(42.2875, -71.13);
    expect(roslindale).toMatch(/Nearest train station: Roslindale Village , \d+ m Commuter Rail/);
    expect(roslindale).toMatch(/Nearest T stop: Forest Hills , [\d.]+ km Orange Line Commuter Rail/);
    expect(at(42.3, -70.9)).not.toContain("Nearest");
  });

  it("has no such line for a place outside them all", () => {
    expect(html(<PlaceDetails place={{ ...place, lat: 42.27, lon: -71.8 }} />)).not.toContain("/neighborhoods/");
  });
});
