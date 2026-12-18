import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

import { PICK_FIRST, RateThisPlace, RateView, rememberedStars, submitRating } from "./RateThisPlace";

// Rating a place (decision F.25): five radio buttons and a Save button, in words for screen
// readers; nothing about the person is sent, and this device remembers that it rated.

const html = (node: React.ReactNode) => renderToStaticMarkup(<>{node}</>);
const text = (out: string) => out.replace(/<[^>]+>/g, "");
const noop = () => {};
const view = (over: Partial<React.ComponentProps<typeof RateView>> = {}) =>
  html(<RateView name="Sorelle" chosen={null} state={{ kind: "idle" }} remembered={null} hydrated onChoose={noop} onSave={noop} {...over} />);

/** A localStorage that keeps items in a Map. */
function stubStorage(items: Record<string, string> = {}): Map<string, string> {
  const store = new Map(Object.entries(items));
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
  });
  return store;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("RateView", () => {
  it('is a group named "Rate this place" with five radio buttons named 1 to 5 stars and a Save rating button', () => {
    const out = view();
    expect(out).toMatch(/<h2 id="rate-place"[^>]*>Rate this place<\/h2>/);
    expect(out).toMatch(/<fieldset[^>]*aria-labelledby="rate-place"/);
    expect(out.match(/type="radio"/g)).toHaveLength(5);
    for (const name of ["1 star", "2 stars", "3 stars", "4 stars", "5 stars"]) {
      expect(out).toContain(`<span class="sr-only">${name}</span>`);
    }
    expect(out).toMatch(/<button[^>]*type="submit"[^>]*>Save rating<\/button>/);
    expect(out).toMatch(/<p[^>]*aria-live="polite"/);
  });

  it("takes no space without scripts, and keeps its space while they load", () => {
    expect(view()).toMatch(/<section[^>]*class="js-only /);
    expect(view({ hydrated: false })).toMatch(/<section[^>]*class="js-only invisible /);
  });

  it("checks the stars chosen", () => {
    const out = view({ chosen: 4 });
    expect(out.match(/checked=""/g)).toHaveLength(1);
    expect(out).toMatch(/value="4"[^>]*checked=""|checked=""[^>]*value="4"/);
  });

  it("after saving: Saved. Thank you, and no second summary (the page's own one is refreshed)", () => {
    // Review finding: the widget's summary and the page's older one disagreed on one screen.
    const out = view({ chosen: 5, state: { kind: "saved", stars: 5 } });
    expect(text(out)).toContain("Saved. Thank you.");
    expect(text(out)).not.toMatch(/out of 5|so far|No ratings/);
    expect(out).toMatch(/<button[^>]*aria-disabled="true"[^>]*>Save rating/);
  });

  it("a place rated on this device shows what was given, and the form stays put but locked", () => {
    const out = view({ remembered: 4 });
    expect(text(out)).toContain("You rated this 4 stars on this device.");
    expect(out).toMatch(/value="4"[^>]*checked=""|checked=""[^>]*value="4"/);
    expect(out).toMatch(/<button[^>]*aria-disabled="true"[^>]*>Save rating/);
  });

  it("shows a failure's message", () => {
    expect(text(view({ state: { kind: "failed", message: "Ratings are paused for today." } }))).toContain(
      "Ratings are paused for today.",
    );
  });
});

describe("submitRating", () => {
  it("without a choice says to pick stars first and sends nothing", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    expect(await submitRating("osm:node/1", null)).toEqual({ kind: "failed", message: PICK_FIRST });
    expect(PICK_FIRST).toBe("Pick 1 to 5 stars first.");
    expect(fetch).not.toHaveBeenCalled();
  });

  it("sends only the place and the stars, and remembers the rating on this device", async () => {
    const store = stubStorage();
    const calls: { url: string; body: unknown }[] = [];
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      calls.push({ url, body: JSON.parse(String(init.body)) });
      return new Response(JSON.stringify({ place: "osm:node/1", visitorRating: { count: 3, average: 4 } }), {
        status: 200,
      });
    });
    expect(await submitRating("osm:node/1", 4)).toEqual({ kind: "saved", stars: 4 });
    expect(calls).toEqual([{ url: "/api/v1/ratings", body: { place: "osm:node/1", stars: 4 } }]);
    expect(store.get("bostonbites-rated:osm:node/1")).toBe("4");
    expect(rememberedStars("osm:node/1")).toBe(4);
  });

  it("ratings_full shows the API's own message, which says which limit; a network failure says it wasn't saved", async () => {
    // Review finding: "paused for today" was wrong when only this place, or the table, was full.
    stubStorage();
    const full = "This place has had all the ratings it can take today.";
    vi.stubGlobal("fetch", async () =>
      new Response(JSON.stringify({ error: { code: "ratings_full", message: full } }), { status: 503 }),
    );
    expect(await submitRating("osm:node/1", 3)).toEqual({ kind: "failed", message: full });
    vi.stubGlobal("fetch", async () => {
      throw new TypeError("offline");
    });
    expect(await submitRating("osm:node/1", 3)).toEqual({
      kind: "failed",
      message: "Couldn't reach bostonbites, so your rating wasn't saved.",
    });
  });
});

describe("rememberedStars", () => {
  it("is null without storage, for nothing stored, and for anything but 1 to 5", () => {
    expect(rememberedStars("osm:node/1")).toBeNull();
    stubStorage({ "bostonbites-rated:a": "9", "bostonbites-rated:b": "x", "bostonbites-rated:c": "2" });
    expect(rememberedStars("a")).toBeNull();
    expect(rememberedStars("b")).toBeNull();
    expect(rememberedStars("none")).toBeNull();
    expect(rememberedStars("c")).toBe(2);
  });
});

describe("RateThisPlace", () => {
  it("renders the form in the server's HTML, invisible until scripts run", () => {
    expect(html(<RateThisPlace placeKey="osm:node/1" name="Sorelle" />)).toMatch(/class="js-only invisible /);
  });
});
