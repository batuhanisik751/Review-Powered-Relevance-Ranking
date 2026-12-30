import { describe, expect, it } from "vitest";

import { haversineKm } from "./search/geo";
import { lineLabels, nearestStations, stationNamed } from "./stations";

const named = (text: string) => stationNamed("boston", text)?.station.name ?? null;
const said = (text: string) => stationNamed("boston", text)?.said ?? null;

describe("stationNamed", () => {
  it("finds a station with the word for one after its name", () => {
    for (const [text, name] of [
      ["park street station", "Park Street"],
      ["copley t stop", "Copley"],
      ["davis t", "Davis"],
      ["wonderland subway stop", "Wonderland"],
      ["roslindale village commuter rail", "Roslindale Village"],
      ["south station", "South Station"],
      ["south station t stop", "South Station"],
      ["kendall mit station", "Kendall/MIT"],
      ["kendall station", "Kendall/MIT"],
    ]) {
      expect(named(text), text).toBe(name);
      expect(said(text), text).toBe(true);
    }
  });

  it("knows the short ways to write a name", () => {
    expect(named("park st station")).toBe("Park Street");
    expect(named("mass ave station")).toBe("Massachusetts Avenue");
    expect(named("st marys street station")).toBe("Saint Mary's Street");
    expect(named("harvard square station")).toBe("Harvard");
    expect(named("central sq t stop")).toBe("Central");
    expect(named("hynes station")).toBe("Hynes Convention Center"); // the start of only one name
  });

  it("takes a name alone only when it means nothing else", () => {
    expect(named("copley")).toBe("Copley");
    expect(said("copley")).toBe(false);
    expect(named("mit")).toBe("Kendall/MIT");
    // Long streets, and a town and a square elsewhere: these need the word.
    for (const text of ["washington street", "park street", "broadway", "arlington", "union square"]) {
      expect(named(text), text).toBeNull();
      expect(named(`${text} station`), text).not.toBeNull();
    }
    expect(named("hynes")).toBeNull();
  });

  it("isn't fooled by other stations and stops", () => {
    for (const text of ["gas station", "police station", "the bus stop", "train station", "station", "t", "stop", "", "boston station"]) {
      expect(named(text), text).toBeNull();
    }
  });
});

describe("nearestStations", () => {
  it("gives the closest T stop with its lines", () => {
    const [stop, ...rest] = nearestStations({ lat: 42.3563, lon: -71.063 });
    expect(stop.name).toBe("Park Street");
    expect(stop.train).toBe(false);
    expect(stop.lines.map((l) => l.name)).toEqual(["Red Line", "Green Line"]);
    expect(stop.lines[0].color).toMatch(/^#[0-9A-F]{6}$/);
    expect(stop.km).toBeLessThan(0.1);
    expect(rest).toEqual([]);
  });

  it("adds a commuter rail station when that one is closer", () => {
    const roslindale = { lat: 42.2875, lon: -71.13 };
    const [train, stop] = nearestStations(roslindale);
    expect(train).toMatchObject({ name: "Roslindale Village", train: true });
    expect(train.lines.map((l) => l.name)).toEqual(["Commuter Rail"]);
    expect(stop).toMatchObject({ name: "Forest Hills", train: false });
    expect(stop.km).toBeGreaterThan(train.km);
  });

  it("measures as the search does, and says nothing about stations too far to walk to", () => {
    const here = { lat: 42.35, lon: -71.077581 };
    const [stop] = nearestStations(here);
    expect(stop.name).toBe("Copley");
    expect(stop.km).toBeCloseTo(haversineKm(here, stationNamed("boston", "copley")!.station), 9);
    expect(nearestStations({ lat: 42.3, lon: -70.9 })).toEqual([]); // the harbor islands
  });
});

it("lineLabels names each line with its color, in the T's order", () => {
  expect(lineLabels("boston", ["red", "commuter-rail"]).map((l) => l.name)).toEqual(["Red Line", "Commuter Rail"]);
});
