import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

// The place page's rating form refreshes the page through Next's router, which only runs inside
// the app (components/place/RateThisPlace.tsx).
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

import { PlaceDetails } from "@/components/place/PlaceDetails";
import type { PlaceView } from "@/lib/api/place";
import { osmNoteUrl, osmPinUrl, PLACE_MAP_ALT, RESULTS_MAP_ALT } from "@/lib/site/map";

import { MapFrame } from "./MapFrame";
import { PlaceMap } from "./PlaceMap";
import { ResultsMap } from "./ResultsMap";

const html = (node: React.ReactNode) => renderToStaticMarkup(<>{node}</>);

const PLACE: PlaceView = {
  key: "wikivoyage:Boston/Charlestown#Sorelle Bakery and Café",
  name: "Sorelle Bakery and Café",
  categories: ["bakery", "cafe"],
  address: "100 City Sq, Charlestown",
  city: "Boston",
  region: "MA",
  country: "US",
  lat: 42.3712,
  lon: -71.0612,
  attributes: { wifi: true, takeout: true, delivery: false, wheelchair: "limited" },
  rating: null,
  ratingCount: null,
  website: "https://example.org/sorelle",
  phone: "+1 617-555-0100",
  hours: [[480, 900]],
  openingHours: "Mo 08:00-15:00",
  dataAsOf: "2026-12-07",
  osm: "node/42",
  sources: [
    {
      id: "wikivoyage",
      name: "Wikivoyage",
      license: "CC BY-SA 4.0",
      attribution: "Wikivoyage contributors",
      url: "https://en.wikivoyage.org/wiki/Boston/Charlestown",
    },
    {
      id: "osm",
      name: "OpenStreetMap",
      license: "ODbL-1.0",
      attribution: "© OpenStreetMap contributors",
      url: "https://www.openstreetmap.org/copyright",
    },
  ],
  evidence: [
    { chunkId: 1, kind: "profile", text: "Sorelle Bakery and Café. Bakery, cafe.", attribution: null },
    {
      chunkId: 2,
      kind: "description",
      text: "A neighborhood bakery with good coffee.",
      attribution: {
        sourceId: "wikivoyage",
        url: "https://en.wikivoyage.org/wiki/Boston/Charlestown",
        license: "CC BY-SA 4.0",
        licenseUrl: "https://creativecommons.org/licenses/by-sa/4.0/",
      },
    },
  ],
  indexVersion: 6,
};

describe("MapFrame", () => {
  it("map frame has a region label and text alternative", () => {
    const out = html(
      <MapFrame label="Map of these results" alt={RESULTS_MAP_ALT}>
        <div id="canvas" />
      </MapFrame>,
    );
    expect(out).toMatch(/role="region"[^>]*aria-label="Map of these results"|aria-label="Map of these results"[^>]*role="region"/);
    expect(out).toContain("The same places are in the list.");
    expect(out).toContain('id="canvas"');
  });

  it("fallback text shows when the map errors", () => {
    const out = html(
      <MapFrame label="Map" alt={RESULTS_MAP_ALT} failed>
        <div id="canvas" />
      </MapFrame>,
    );
    expect(out).toContain("Map unavailable. The same places are in the list.");
    expect(out).not.toContain('id="canvas"');
  });

  it("a place's map points to the OpenStreetMap link, since a place page has no list", () => {
    expect(PLACE_MAP_ALT).not.toContain("list");
    expect(PLACE_MAP_ALT).toContain("OpenStreetMap");
    const out = html(<MapFrame label="Map of A" alt={PLACE_MAP_ALT} failed />);
    expect(out).toContain(`Map unavailable. ${PLACE_MAP_ALT}`);
  });
});

describe("ResultsMap", () => {
  it("renders on the server without the map or its button, which needs scripts", () => {
    const result = {
      placeId: 1,
      score: 1,
      scoreParts: { relevance: 1, distance: 0, rating: 0, attributes: 0 },
      evidence: [],
      key: "osm:node/1",
      name: "A",
      categories: [],
      address: "",
      lat: 42.36,
      lon: -71.06,
      attributes: [],
      missing: {},
      hours: null,
      sources: ["osm"],
      voteToken: null,
    };
    // Without JavaScript there is no map, so no button, no box and no empty "Map"
    // landmark: both placements render only after hydration.
    expect(html(<ResultsMap results={[result]} first={21} layout="phone" />)).toBe("");
    expect(html(<ResultsMap results={[result]} first={21} layout="wide" />)).toBe("");
  });

  it("the place map's box is hidden without JavaScript and holds no map on the server", () => {
    // The box stays in the server's HTML so the page doesn't shift when the map loads;
    // noscript:hidden (CSS's scripting: none) hides it when scripts are off.
    const out = html(<PlaceMap lat={42.36} lon={-71.06} name="A" />);
    expect(out).toMatch(/^<div class="[^"]*h-64[^"]*noscript:hidden/);
    expect(out).not.toContain("Map of A");
  });

  it("renders nothing without results", () => {
    expect(html(<ResultsMap results={[]} first={1} layout="wide" />)).toBe("");
  });
});

describe("PlaceDetails", () => {
  it("the place page shows name, address, attributes, website and phone links, all evidence with attribution, sources with license, data date, and an OpenStreetMap link for the pin", () => {
    const out = html(<PlaceDetails place={PLACE} />);
    expect(out).toMatch(/<h1[^>]*>Sorelle Bakery and Café<\/h1>/);
    expect(out).toContain("100 City Sq, Charlestown");
    // Attributes the place has, in config/attributes.json's words; not the false ones.
    expect(out).toContain("Wifi");
    expect(out).toContain("Takeout");
    expect(out).not.toMatch(/>Delivery</);
    expect(out).toContain("Limited wheelchair access");
    expect(out).toContain('href="https://example.org/sorelle"');
    expect(out).toContain('href="tel:+16175550100"');
    expect(out).toContain("A neighborhood bakery with good coffee.");
    expect(out).toContain("Sorelle Bakery and Café. Bakery, cafe.");
    expect(out).toContain('href="https://creativecommons.org/licenses/by-sa/4.0/"');
    expect(out).toContain("CC BY-SA 4.0");
    expect(out).toContain("ODbL-1.0");
    expect(out).toContain('href="https://www.openstreetmap.org/copyright"');
    expect(out).toContain("Dec 7, 2026");
    expect(out).toContain(`href="${osmPinUrl(PLACE.lat, PLACE.lon).replace(/&/g, "&amp;")}"`);
  });

  it("puts the details before the map in the page, so Tab reaches them first (the grid still shows the map on the right)", () => {
    const out = html(<PlaceDetails place={PLACE} />);
    const map = out.indexOf('aria-label="Map"');
    expect(map).toBeGreaterThan(-1);
    expect(out.indexOf('aria-labelledby="contact"')).toBeLessThan(map);
    expect(out.indexOf('aria-labelledby="sources"')).toBeLessThan(map);
  });

  it("has the place's hours near the top (decision F.35)", () => {
    const out = html(<PlaceDetails place={PLACE} />);
    expect(out).toMatch(/<h2 id="hours"[^>]*>Hours<\/h2>/);
    expect(out).toContain("8 AM to 3 PM");
    expect(out.indexOf('aria-labelledby="hours"')).toBeLessThan(out.indexOf('aria-labelledby="contact"'));
    const none = html(<PlaceDetails place={{ ...PLACE, hours: null, openingHours: null }} />);
    expect(none).toContain("Hours aren&#x27;t listed.");
  });

  it("names each source's license once", () => {
    const wv = { ...PLACE.sources[0], attribution: "Text from Wikivoyage, CC BY-SA 4.0" };
    const out = html(<PlaceDetails place={{ ...PLACE, sources: [wv, PLACE.sources[1]] }} />);
    const sources = out.slice(out.indexOf('aria-labelledby="sources"'));
    expect(sources.match(/CC BY-SA 4\.0/g)).toHaveLength(1);
    expect(sources).toContain("\u00a9 OpenStreetMap contributors. License: ODbL-1.0.");
  });

  it("links only http and https websites", () => {
    const out = html(<PlaceDetails place={{ ...PLACE, website: "javascript:alert(1)" }} />);
    expect(out).not.toContain("javascript:");
  });

  it("leaves out what the place doesn't have", () => {
    const bare = { ...PLACE, address: null, website: null, phone: null, attributes: {}, evidence: [] };
    const out = html(<PlaceDetails place={bare} />);
    expect(out).not.toContain("tel:");
    expect(out).not.toContain("Website");
    expect(out).toMatch(/<h1[^>]*>Sorelle/);
  });
});

describe("PlaceDetails: what isn't there, and fixing it (decisions F.28 and F.29)", () => {
  const section = (over: Partial<PlaceView> = {}) => {
    const out = html(<PlaceDetails place={{ ...PLACE, ...over }} />);
    const start = out.indexOf('<section aria-labelledby="features"');
    expect(start).toBeGreaterThanOrEqual(0);
    return out.slice(start, out.indexOf("</section>", start));
  };
  const text = (out: string) =>
    out
      .replace(/<[^>]+>/g, " ")
      .replace(/&#x27;/g, "'")
      .replace(/\s+/g, " ");

  it("keeps what the place has, what it is known to lack, and what isn't listed apart", () => {
    const out = section();
    const has = out.slice(0, out.indexOf("No delivery"));
    for (const words of ["Limited wheelchair access", "Takeout", "Wifi"]) expect(has).toContain(words);
    expect(out).toMatch(/<li[^>]*border-dashed[^>]*>No delivery<\/li>/);
    expect(text(out)).toContain(
      "Not listed: gluten-free options, outdoor seating, vegan options, and vegetarian options.",
    );
  });

  it("leaves the not-listed line out when everything is known", () => {
    const attributes = {
      vegan: true, vegetarian: true, gluten_free: false, outdoor_seating: true,
      wheelchair: "no", takeout: true, delivery: false, wifi: true,
    };
    const out = section({ attributes });
    expect(text(out)).not.toContain("Not listed");
    expect(text(out)).toContain("Not wheelchair accessible");
  });

  it("doesn't call a feature unlisted when the page's own text names it", () => {
    const evidence = [{ chunkId: 1, kind: "description", text: "A cozy patio, and vegan pastries.", attribution: null }];
    expect(text(section({ evidence }))).toContain("Not listed: gluten-free options.");
  });

  it("says why nothing is known of a place OpenStreetMap has no record of", () => {
    const out = text(section({ attributes: {}, osm: null }));
    // "isn't listed", not "isn't known": the text below may say more (O2 Vegan Cafe has no record).
    expect(out).toContain("Features such as wifi and takeout aren't listed.");
    expect(out).toContain("found no record it could match to this place");
    expect(out).not.toContain("Not listed:");
  });

  it("offers a note at the place's spot, in a new tab, with what to write and when it shows here", () => {
    const out = section();
    const url = osmNoteUrl(PLACE.lat, PLACE.lon).replace(/&/g, "&amp;");
    expect(out).toContain(`<a href="${url}" target="_blank" rel="noopener noreferrer"`);
    expect(text(out)).toContain("Fix this listing");
    expect(text(out)).toContain("You usually don't need an account");
    expect(text(out)).toContain("write what you know yourself, not what another site says");
    // A merged place takes these from Overture first (engine/ingest/merge.py), so a fix on
    // OpenStreetMap may not change them here; its features come from OpenStreetMap alone.
    expect(text(out)).toContain("features and hours reach bostonbites with a monthly data refresh");
    expect(text(out)).toContain(
      "The name, address and contact details, and whether a place is still listed at all, may come from another source",
    );
  });

  it("links the place's own record for those with an account, and not when there is none", () => {
    expect(section()).toContain('href="https://www.openstreetmap.org/node/42"');
    expect(section({ osm: "way/7" })).toContain('href="https://www.openstreetmap.org/way/7"');
    expect(section({ osm: null })).not.toMatch(/openstreetmap\.org\/(node|way)/);
    expect(section({ osm: "node/1?x=javascript:" })).not.toMatch(/openstreetmap\.org\/node/);
  });
});
