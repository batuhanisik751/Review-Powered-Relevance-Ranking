import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

// The place page's rating form refreshes the page through Next's router, which only runs inside
// the app (components/place/RateThisPlace.tsx).
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

import { PlaceDetails } from "@/components/place/PlaceDetails";
import type { PlaceView } from "@/lib/api/place";
import { osmPinUrl, PLACE_MAP_ALT, RESULTS_MAP_ALT } from "@/lib/site/map";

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
  dataAsOf: "2026-12-07",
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
    expect(out).not.toContain("Delivery");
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
