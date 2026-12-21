import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { KINDS, kindOf } from "./kind";
import {
  MAX_SAVED,
  parseSaved,
  readSaved,
  removePlace,
  restorePlace,
  SAVED_KEY,
  type SavedPlace,
  savePlace,
  savePlaces,
  slotsFor,
  subscribeSaved,
} from "./saved";

// Saved places (decision F.26): kept in this browser's localStorage only, so what comes out of it
// may be old, broken or edited by hand, and another tab may have changed it.

const place = (n: number | string) => ({
  key: `osm:node/${n}`,
  name: `Place ${n}`,
  categories: ["cafe"],
  address: `${n} Main St`,
});
const entry = (n: number | string, list: "want" | "been", at: number): SavedPlace => ({ ...place(n), list, at });

let store: Map<string, string>;
let events: EventTarget;

beforeEach(() => {
  store = new Map();
  events = new EventTarget();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
  });
  vi.stubGlobal("window", events);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("parseSaved", () => {
  it.each([
    [null],
    [""],
    ["not json"],
    ["null"],
    ["7"],
    ['{"v":1}'],
    ['{"v":1,"places":7}'],
    ['{"v":2,"places":[]}'],
    ["[]"],
  ])("reads %j as no places", (raw) => {
    expect(parseSaved(raw)).toEqual([]);
  });

  it("keeps the good entries, newest first, and drops the broken ones", () => {
    const raw = JSON.stringify({
      v: 1,
      places: [
        entry(1, "want", 10),
        entry(2, "been", 30),
        { ...entry(3, "want", 20), list: "maybe" },
        { ...entry(4, "want", 20), key: "" },
        { ...entry(5, "want", 20), name: 5 },
        { ...entry(6, "want", 20), categories: "cafe" },
        { ...entry(7, "want", 20), at: "yesterday" },
        { ...entry(8, "want", 20), address: 8 },
        { ...entry(9, "want", 20), key: "x".repeat(201) },
        { ...entry(10, "want", 20), key: "osm:node/\ud800" }, // half a character: no link can hold it
        null,
        "x",
      ],
    });
    expect(parseSaved(raw).map((p) => p.key)).toEqual(["osm:node/2", "osm:node/1"]);
  });

  it("takes any words as categories without breaking the picture tile", () => {
    // Review finding: "constructor" is a name every plain object has, so it named no kind and broke
    // the page until the browser's data was cleared.
    for (const c of ["constructor", "toString", "__proto__"]) expect(KINDS[kindOf([c])]).toBe(KINDS.restaurant);
  });

  it("keeps one entry per place, the newest", () => {
    const raw = JSON.stringify({ v: 1, places: [entry(1, "want", 10), entry(1, "been", 20)] });
    expect(parseSaved(raw)).toEqual([entry(1, "been", 20)]);
  });

  it("reads at most MAX_SAVED places", () => {
    const places = Array.from({ length: MAX_SAVED + 5 }, (_, i) => entry(i, "want", i));
    expect(parseSaved(JSON.stringify({ v: 1, places }))).toHaveLength(MAX_SAVED);
  });
});

describe("saving", () => {
  it("saves a place in a list, with only what the lists show", () => {
    const extra = { ...place(1), voteToken: "secret", distanceKm: 0.4, lat: 42.36 };
    expect(savePlace(extra, "want", 100)).toBe("saved");
    expect(JSON.parse(store.get(SAVED_KEY)!)).toEqual({ v: 1, places: [entry(1, "want", 100)] });
  });

  it("moves a place to the other list rather than keeping it in both", () => {
    savePlace(place(1), "want", 100);
    savePlace(place(1), "been", 200);
    expect(readSaved()).toEqual([entry(1, "been", 200)]);
  });

  it("removes a place", () => {
    savePlace(place(1), "want", 100);
    savePlace(place(2), "want", 200);
    expect(removePlace("osm:node/1")).toBe("saved");
    expect(readSaved().map((p) => p.key)).toEqual(["osm:node/2"]);
  });

  it("restores a place as it was: its list and its spot", () => {
    for (const n of [1, 2, 3]) savePlace(place(n), "want", n * 100);
    const old = readSaved()[1];
    savePlace(place(2), "been", 900);
    expect(restorePlace(old)).toBe("saved");
    expect(readSaved().map((p) => [p.key, p.list])).toEqual([
      ["osm:node/3", "want"],
      ["osm:node/2", "want"],
      ["osm:node/1", "want"],
    ]);
  });

  it("starts from what is stored now, so another tab's change isn't lost", () => {
    savePlace(place(1), "want", 100);
    readSaved();
    store.set(SAVED_KEY, JSON.stringify({ v: 1, places: [entry(1, "want", 100), entry(2, "been", 150)] }));
    savePlace(place(3), "want", 200);
    expect(readSaved().map((p) => p.key)).toEqual(["osm:node/3", "osm:node/2", "osm:node/1"]);
  });

  it("says when the lists are full, and still lets a saved place move", () => {
    const places = Array.from({ length: MAX_SAVED }, (_, i) => entry(i, "want", i));
    store.set(SAVED_KEY, JSON.stringify({ v: 1, places }));
    expect(savePlace(place("new"), "want", 9999)).toBe("full");
    expect(savePlace(place(3), "been", 9999)).toBe("saved");
    expect(readSaved()).toHaveLength(MAX_SAVED);
  });

  it("says when the browser won't keep it, and doesn't show it as saved", () => {
    vi.stubGlobal("localStorage", {
      getItem: () => null,
      setItem: () => {
        throw new DOMException("no", "QuotaExceededError");
      },
    });
    expect(savePlace(place(1), "want", 100)).toBe("off");
    expect(readSaved()).toEqual([]);
  });

  it("reads as nothing where storage can't be opened at all", () => {
    vi.stubGlobal("localStorage", undefined);
    expect(readSaved()).toEqual([]);
    expect(savePlace(place(1), "want", 100)).toBe("off");
  });

  it("adds many at once in the order given, leaving places already saved where they are", () => {
    savePlace(place(2), "been", 50);
    expect(savePlaces([place(1), place(2), place(3)], "want", 100)).toEqual({ outcome: "saved", added: 2 });
    expect(readSaved().map((p) => [p.key, p.list])).toEqual([
      ["osm:node/1", "want"],
      ["osm:node/3", "want"],
      ["osm:node/2", "been"],
    ]);
  });

  it("adding many past the limit adds what fits and says it is full", () => {
    const places = Array.from({ length: MAX_SAVED - 1 }, (_, i) => entry(i, "want", i));
    store.set(SAVED_KEY, JSON.stringify({ v: 1, places }));
    expect(savePlaces([place("a"), place("b")], "want", 9999)).toEqual({ outcome: "full", added: 1 });
    expect(readSaved()).toHaveLength(MAX_SAVED);
  });
});

describe("subscribing", () => {
  it("gives the same array until something changes, as useSyncExternalStore needs", () => {
    savePlace(place(1), "want", 100);
    expect(readSaved()).toBe(readSaved());
  });

  it("calls back for this tab's saves and for another tab's, not for other keys", () => {
    const onChange = vi.fn();
    const stop = subscribeSaved(onChange);
    savePlace(place(1), "want", 100);
    expect(onChange).toHaveBeenCalledTimes(1);
    const other = (key: string | null) => Object.assign(new Event("storage"), { key });
    events.dispatchEvent(other(SAVED_KEY));
    events.dispatchEvent(other(null)); // storage cleared
    expect(onChange).toHaveBeenCalledTimes(3);
    events.dispatchEvent(other("bostonbites-theme"));
    expect(onChange).toHaveBeenCalledTimes(3);
    stop();
    savePlace(place(2), "want", 200);
    expect(onChange).toHaveBeenCalledTimes(3);
  });
});

describe("slotsFor", () => {
  it("shows a list's places, newest first", () => {
    const places = [entry(3, "been", 30), entry(2, "want", 20), entry(1, "want", 10)];
    expect(slotsFor(places, [], "want").map((s) => s.place.key)).toEqual(["osm:node/2", "osm:node/1"]);
  });

  it("keeps the spot of a place that left the list, saying where it went", () => {
    const left = [entry(2, "want", 20), entry(3, "want", 30)];
    const places = [entry(2, "been", 99), entry(4, "want", 40), entry(1, "want", 10)];
    expect(slotsFor(places, left, "want").map((s) => [s.place.key, s.left])).toEqual([
      ["osm:node/4", null],
      ["osm:node/3", "removed"],
      ["osm:node/2", "been"],
      ["osm:node/1", null],
    ]);
    expect(slotsFor(places, left, "been").map((s) => [s.place.key, s.left])).toEqual([["osm:node/2", null]]);
  });

  it("drops the note once the place is back in the list", () => {
    const left = [entry(2, "want", 20)];
    expect(slotsFor([entry(2, "want", 50)], left, "want").map((s) => s.left)).toEqual([null]);
  });
});
