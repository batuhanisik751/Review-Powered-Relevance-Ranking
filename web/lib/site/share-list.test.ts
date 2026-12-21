import { describe, expect, it } from "vitest";

import { MAX_BODY_BYTES } from "@/lib/api/schemas";

import { isListHash, MAX_SHARED, parseShared, sharedKeys, sharePath } from "./share-list";

// A shared list is a link: the list is in its # part, which browsers never send (decision F.27).

const AWKWARD = "wikivoyage:Boston/Back Bay#Petit Café, Newbury & ~ (it's good!)";

describe("sharePath and parseShared", () => {
  it("round-trips a list, odd names included", () => {
    const keys = ["overture:ab-12", "osm:node/7", AWKWARD];
    expect(parseShared(new URL(sharePath("want", keys), "https://x.test").hash)).toEqual({ list: "want", keys });
    expect(parseShared(new URL(sharePath("been", keys), "https://x.test").hash)).toEqual({ list: "been", keys });
  });

  it("keeps the list after the #, so the server never gets it", () => {
    const url = new URL(sharePath("want", [AWKWARD]), "https://x.test");
    expect(url.pathname + url.search).toBe("/list");
  });

  it("has no character a chat app would end the link at", () => {
    expect(sharePath("want", [AWKWARD])).toMatch(/^\/list#want=[A-Za-z0-9%._-]+$/);
  });

  it.each([[""], ["#"], ["#want="], ["#want=&&"], ["#maybe=osm%3Anode%2F1"], ["#want"], ["#want=%E0%A4%A"]])(
    "reads %j as no list",
    (hash) => {
      expect(parseShared(hash)).toBeNull();
    },
  );

  it("drops repeats, keys that can't be keys, and anything past the limit", () => {
    expect(parseShared(`#want=a%3A1&a%3A1&${"x".repeat(201)}&a%3A%00&b%3A2`)?.keys).toEqual(["a:1", "b:2"]);
    const many = Array.from({ length: MAX_SHARED + 5 }, (_, i) => `osm%3Anode%2F${i}`).join("&");
    expect(parseShared(`#been=${many}`)?.keys).toHaveLength(MAX_SHARED);
  });

  it("reads a link an app rewrote with plain colons and slashes", () => {
    expect(parseShared("#want=osm:node/1&osm:node/2")?.keys).toEqual(["osm:node/1", "osm:node/2"]);
  });
});

describe("isListHash", () => {
  it("tells a list, even an empty or broken one, from another place in the page", () => {
    expect(["#want=osm%3Anode%2F1", "#been=", "#want=%E0"].map(isListHash)).toEqual([true, true, true]);
    expect(["#main", "", "#wanted=1"].map(isListHash)).toEqual([false, false, false]);
  });
});

describe("sharedKeys", () => {
  it("takes the first MAX_SHARED places", () => {
    const keys = Array.from({ length: 40 }, (_, i) => `osm:node/${i}`);
    expect(sharedKeys(keys)).toEqual(keys.slice(0, MAX_SHARED));
    expect(MAX_SHARED).toBe(30);
  });

  it("stops before the lookup's request would be too big, however long the keys", () => {
    const keys = Array.from({ length: 30 }, (_, i) => `wikivoyage:${"é".repeat(150)}${i}`);
    const kept = sharedKeys(keys);
    expect(kept.length).toBeGreaterThan(5);
    expect(new TextEncoder().encode(JSON.stringify({ keys: kept })).length).toBeLessThanOrEqual(MAX_BODY_BYTES);
  });
});
