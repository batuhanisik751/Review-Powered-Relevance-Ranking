import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import SavedPage, { metadata } from "@/app/saved/page";
import { SiteHeader } from "@/components/site/SiteHeader";
import type { SavedList, SavedPlace } from "@/lib/site/saved";

import { SavedLists, SavedListsView } from "./SavedLists";

// The Saved page (decision F.26): both lists from this browser, with Undo where a place left one.

const html = (node: React.ReactNode) => renderToStaticMarkup(<>{node}</>);
const text = (out: string) =>
  out
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;/g, "'")
    .replace(/\s+/g, " ");
const noop = () => {};
const entry = (n: number, list: SavedList, at: number): SavedPlace => ({
  key: `osm:node/${n}`,
  name: `Place ${n}`,
  categories: ["cafe"],
  address: `${n} Main St`,
  list,
  at,
});
const view = (places: SavedPlace[], left: SavedPlace[] = []) =>
  html(<SavedListsView places={places} left={left} problem={null} onLeave={noop} onUndo={noop} />);
/** One list's section. */
const section = (out: string, id: string) => {
  const start = out.indexOf(`<section aria-labelledby="${id}"`);
  expect(start, id).toBeGreaterThanOrEqual(0);
  return out.slice(start, out.indexOf("</section>", start));
};

describe("SavedListsView", () => {
  it("shows each list with its count, newest first, each place linking to its page", () => {
    const out = view([entry(3, "been", 30), entry(2, "want", 20), entry(1, "want", 10)]);
    const want = section(out, "saved-want");
    expect(text(want)).toContain("Want to try (2)");
    expect(want.indexOf("Place 2")).toBeLessThan(want.indexOf("Place 1"));
    expect(want).toContain('href="/place/osm:node/2"');
    expect(text(want)).toContain("2 Main St");
    expect(want).not.toContain("Place 3");
    expect(text(section(out, "saved-been"))).toContain("Been (1)");
  });

  it("keeps a removed place's spot, with Undo", () => {
    const want = section(view([entry(1, "want", 10)], [entry(2, "want", 20)]), "saved-want");
    expect(text(want)).toContain("Want to try (1)");
    expect(text(want)).toContain("Place 2 was removed.");
    expect(want).toMatch(/<button[^>]*type="button"[^>]*>Undo<span class="sr-only">: Place 2 was removed<\/span><\/button>/);
    expect(want).not.toContain('href="/place/osm:node/2"');
  });

  it("says where a place moved to, with Undo", () => {
    const out = view([entry(2, "been", 99)], [entry(2, "want", 20)]);
    expect(text(section(out, "saved-want"))).toContain("Place 2 moved to Been.");
    expect(section(out, "saved-been")).toContain('href="/place/osm:node/2"');
  });

  it("says a list is empty, and how to fill it when both are", () => {
    expect(text(section(view([entry(1, "want", 10)]), "saved-been"))).toContain("Nothing here yet.");
    const none = view([]);
    expect(text(none)).toContain("You haven't saved any places yet.");
    expect(none).toContain('href="/"');
    expect(none).not.toContain("<section");
  });
});

describe("the Saved page", () => {
  it("says the lists stay in this browser, and what to do without scripts", () => {
    const out = html(<SavedPage />);
    expect(out).toMatch(/<h1[^>]*>Saved places<\/h1>/);
    expect(text(out)).toContain("Kept in this browser, not by bostonbites");
    expect(text(out)).toContain("clearing this browser's data erases them");
    expect(out).toMatch(/<noscript>.*JavaScript.*<\/noscript>/);
  });

  it("is kept out of search engines: it is empty to everyone else", () => {
    expect(metadata.robots).toEqual({ index: false });
  });

  it("doesn't guess before the browser's lists are read", () => {
    const out = html(<SavedLists />);
    expect(text(out)).toContain("Loading your lists");
    expect(text(out)).not.toContain("haven't saved");
  });

  it("is linked from every page's header", () => {
    expect(html(<SiteHeader />)).toContain('href="/saved"');
  });
});
