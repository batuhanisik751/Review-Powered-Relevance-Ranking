import { describe, expect, it } from "vitest";

import { askedAttributes, featureNames, FEATURES, provedBy } from "./features";

describe("features", () => {
  it("vegan food proves vegetarian, and nothing else proves another", () => {
    expect(provedBy("vegetarian")).toEqual(["vegetarian", "vegan"]);
    for (const f of FEATURES.filter((f) => f !== "vegetarian")) expect(provedBy(f)).toEqual([f]);
  });

  it("a result shows what the words or a filter asked for, each once", () => {
    const parsed = { attributes: ["wifi"] };
    expect(askedAttributes({ parsed, filters: ["vegetarian", "wifi"] })).toEqual(["wifi", "vegetarian", "vegan"]);
    // An answer from before filters, after a rollback.
    expect(askedAttributes({ parsed })).toEqual(["wifi"]);
  });

  it("names them in one phrase", () => {
    expect(featureNames(["wheelchair"])).toBe("wheelchair access");
    expect(featureNames(["takeout", "vegan", "wifi"])).toBe("takeout, vegan options, and wifi");
  });
});
