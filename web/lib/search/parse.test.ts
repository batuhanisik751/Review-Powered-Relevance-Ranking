import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { CITIES, NEAR_ME } from "./config";
import { normalize } from "./normalize";
import { MAX_QUERY_CHARS, parseQuery } from "./parse";

const cases = JSON.parse(
  readFileSync(
    fileURLToPath(
      new URL("../../../tests/fixtures/normalize_cases.json", import.meta.url),
    ),
    "utf8",
  ),
) as [string, string][];

describe("normalize", () => {
  it("normalize matches the Python gazetteer", () => {
    for (const [input, expected] of cases)
      expect(normalize(input), input).toBe(expected);
  });
});

describe("parseQuery", () => {
  it("parseQuery extracts and removes the city", () => {
    const pq = parseQuery("cafe with lattes in boston", CITIES);
    expect(pq.city?.slug).toBe("boston");
    expect(pq.matchText).toBe("cafe with lattes");
    expect(pq.unsupportedPlace).toBeNull();
  });

  it("parseQuery reports unsupported city", () => {
    const pq = parseQuery("Pizza in San Francisco", CITIES);
    expect(pq.unsupportedPlace).toBe("san francisco");
    expect(pq.city).toBeNull();
    expect(pq.matchText).toBe("pizza");
  });

  it("big cities that local places are named after are outside after \"in\"", () => {
    for (const [q, place] of [
      ["pizza in new york", "new york"],
      ["pizza in Providence", "providence"],
      ["tacos in paris", "paris"],
    ]) {
      const pq = parseQuery(q, CITIES);
      expect(pq.unsupportedPlace, q).toBe(place);
      expect(pq.city, q).toBeNull();
    }
    // After other words they may be a Boston street or shop, so they stay search words.
    for (const q of ["coffee near paris", "bagels at new york"]) {
      const pq = parseQuery(q, CITIES);
      expect(pq.unsupportedPlace, q).toBeNull();
      expect(pq.matchText, q).toBe(normalize(q));
    }
  });

  it("every near-me phrase asks for a location", () => {
    expect(NEAR_ME).toContain("near here");
    for (const q of [...NEAR_ME.map((p) => `coffee ${p}`), "coffee near-me", "Coffee  NEAR  me"]) {
      const pq = parseQuery(q, CITIES);
      expect(pq.nearMe, q).toBe(true);
      expect(pq.matchText, q).toBe("coffee");
    }
  });

  it("a state after the place is dropped", () => {
    for (const q of ["pizza in Boston, MA", "pizza in boston massachusetts", "pizza in Boston, Mass."]) {
      const pq = parseQuery(q, CITIES);
      expect(pq.city?.slug, q).toBe("boston");
      expect(pq.matchText, q).toBe("pizza");
    }
    expect(parseQuery("pizza in cambridge ma", CITIES).matchText).toBe("pizza cambridge");
    expect(parseQuery("pizza in Worcester, MA", CITIES).unsupportedPlace).toBe("worcester");
    // Not after a place, it stays a search word.
    expect(parseQuery("pizza ma", CITIES).matchText).toBe("pizza ma");
  });

  it("Boston street names are not places outside Boston", () => {
    for (const q of ["cannoli at hanover", "coffee near arlington", "dim sum near tyler"]) {
      const pq = parseQuery(q, CITIES);
      expect(pq.unsupportedPlace, q).toBeNull();
      expect(pq.matchText, q).toBe(normalize(q)); // ordinary search words
    }
  });

  it("parseQuery detects attributes", () => {
    const pq = parseQuery("vegan cafe with wifi", CITIES);
    expect([...pq.attributes].sort()).toEqual(["vegan", "wifi"]);
    expect(pq.matchText).toBe("vegan cafe with wifi"); // the words still help matching
    expect(
      [...parseQuery("Wi-Fi, take-out & a patio", CITIES).attributes].sort(),
    ).toEqual(["outdoor_seating", "takeout", "wifi"]);
  });

  it("parseQuery turns a named area into a location", () => {
    const pq = parseQuery("pizza in the North End", CITIES);
    expect(pq.city?.slug).toBe("boston");
    expect(pq.area?.name).toBe("north end");
    expect(pq.area?.radiusKm).toBeGreaterThan(0); // an OpenStreetMap outline
    expect(pq.matchText).toBe("pizza"); // the area words are not search words
    for (const [q, area, text] of [
      ["brunch in the South End", "south end", "brunch"],
      ["oysters in back bay", "back bay", "oysters"],
      ["dumplings in chinatown", "chinatown", "dumplings"],
      ["coffee near fenway", "fenway", "coffee"], // part of Wikivoyage's "Fenway-Kenmore"
      ["coffee in the port", "the port", "coffee"], // "the" is part of this name
    ]) {
      const p = parseQuery(q, CITIES);
      expect(p.area?.name, q).toBe(area);
      expect(p.matchText, q).toBe(text);
    }
  });

  it("parseQuery turns a T stop into a location", () => {
    for (const [q, area, station, text] of [
      ["coffee near Park Street station", "park street station", "Park Street", "coffee"],
      ["coffee near the Park St. T stop", "park street station", "Park Street", "coffee"],
      ["tacos at South Station", "south station", "South Station", "tacos"],
      ["ramen near Kendall/MIT", "kendall mit station", "Kendall/MIT", "ramen"],
      ["ramen in Kendall Square", "kendall mit station", "Kendall/MIT", "ramen"],
      ["lunch near Copley, MA", "copley station", "Copley", "lunch"],
      ["pizza around wellington", "wellington station", "Wellington", "pizza"], // not New Zealand's
    ]) {
      const p = parseQuery(q, CITIES);
      expect(p.area?.name, q).toBe(area);
      expect(p.area?.station?.name, q).toBe(station);
      expect(p.area?.radiusKm, q).toBeNull(); // a point: 500 m around it count as there
      expect(p.city?.slug, q).toBe("boston");
      expect(p.matchText, q).toBe(text);
      expect(p.unsupportedPlace, q).toBeNull();
    }
  });

  it("a neighborhood keeps its name unless the query says station", () => {
    const hood = parseQuery("oysters in back bay", CITIES).area;
    expect(hood).toMatchObject({ name: "back bay" });
    expect(hood?.station).toBeUndefined();
    const stop = parseQuery("oysters near back bay station", CITIES).area;
    expect(stop).toMatchObject({ name: "back bay station", radiusKm: null });
    expect(parseQuery("lunch in chelsea", CITIES).area).toBeNull(); // the town
  });

  it("a stop past the area search covers is a place it doesn't cover", () => {
    const pq = parseQuery("coffee near Wellesley Hills station", CITIES);
    expect(pq.unsupportedPlace).toBe("wellesley hills station");
    expect(pq.area).toBeNull();
  });

  it("words that aren't a stop's name stay search words", () => {
    for (const q of ["snacks at the gas station", "food near the bus stop", "pizza near washington street"]) {
      const pq = parseQuery(q, CITIES);
      expect(pq.area, q).toBeNull();
      expect(pq.matchText, q).toBe(normalize(q));
    }
  });

  it("parseQuery keeps a place with no coordinates in matchText", () => {
    const town = parseQuery("pizza near cambridge", CITIES); // a nearby town from the addresses
    expect(town.city?.slug).toBe("boston");
    expect(town.area).toBeNull();
    expect(town.matchText).toBe("pizza cambridge");
    const district = parseQuery("tacos in allston brighton", CITIES); // Wikivoyage only
    expect(district.area).toBeNull();
    expect(district.matchText).toBe("tacos allston brighton");
  });

  it('parseQuery ignores "in" phrases that are not places', () => {
    const pq = parseQuery("coffee in the morning", CITIES);
    expect(pq.matchText).toBe("coffee in the morning");
    expect(pq.city).toBeNull();
    expect(pq.area).toBeNull();
    expect(pq.unsupportedPlace).toBeNull();
    // A place name in the middle is part of the text, not a location.
    expect(parseQuery("boston cream donut", CITIES).city).toBeNull();
  });

  it("parseQuery detects near me", () => {
    const pq = parseQuery("tacos near me", CITIES);
    expect(pq.nearMe).toBe(true);
    expect(pq.matchText).toBe("tacos");
    expect(parseQuery("sushi nearby", CITIES).nearMe).toBe(true);
    expect(parseQuery("sushi", CITIES).nearMe).toBe(false);
  });

  it("long query is capped", () => {
    const pq = parseQuery("vegan ".repeat(1000), CITIES);
    expect(pq.matchText.length).toBeLessThanOrEqual(MAX_QUERY_CHARS);
    expect(parseQuery("🍕".repeat(400), CITIES).matchText).toBe("");
    // Normalizing can lengthen the text: U+FDFA becomes 4 Arabic words, 18 characters.
    const long = parseQuery("\uFDFA".repeat(MAX_QUERY_CHARS), CITIES).matchText;
    expect(Array.from(long).length).toBeLessThanOrEqual(MAX_QUERY_CHARS);
    const whole = new Set(normalize("\uFDFA".repeat(3)).split(" "));
    for (const w of long.split(" ")) expect(whole.has(w), w).toBe(true); // none cut in half
    expect(long.split(" ").length).toBeGreaterThan(40);
    const word = parseQuery("a".repeat(MAX_QUERY_CHARS + 50), CITIES).matchText;
    expect(word).toBe("a".repeat(MAX_QUERY_CHARS)); // one long word is cut, not dropped
  });

  it("empty and junk queries parse to empty text", () => {
    for (const q of ["", "   ", "!!!", "&"]) {
      const pq = parseQuery(q, CITIES);
      expect(pq.matchText.replace("and", "")).toBe("");
      expect(pq.attributes.size).toBe(0);
    }
  });
});
