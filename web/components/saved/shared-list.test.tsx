import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import ListPage, { metadata } from "@/app/list/page";
import type { ListedPlace } from "@/lib/api/places";

import { SavedListsView } from "./SavedLists";
import { shareLink, ShareListView } from "./ShareList";
import { SharedList, SharedListView, spoken } from "./SharedList";

// Sharing a list and opening one (decision F.27).

const html = (node: React.ReactNode) => renderToStaticMarkup(<>{node}</>);
const text = (out: string) =>
  out
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;/g, "'")
    .replace(/\s+/g, " ");
const noop = () => {};
const PLACE: ListedPlace = {
  key: "osm:node/1",
  name: "Sorelle",
  categories: ["cafe"],
  address: "100 City Sq",
  hours: [[0, 10080]],
  visitorRating: { count: 4, average: 4.5 },
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("shareLink", () => {
  const url = "https://x.test/list#want=a%3A1";

  it("uses the device's share sheet where there is one", async () => {
    const share = vi.fn(async () => {});
    vi.stubGlobal("navigator", { share, clipboard: { writeText: vi.fn() } });
    expect(await shareLink(url)).toBe("shared");
    expect(share).toHaveBeenCalledWith({ title: "A list on bostonbites", url });
  });

  it("says nothing when the visitor closes the share sheet", async () => {
    const writeText = vi.fn();
    const share = async () => {
      throw new DOMException("closed", "AbortError");
    };
    vi.stubGlobal("navigator", { share, clipboard: { writeText } });
    expect(await shareLink(url)).toBe("idle");
    expect(writeText).not.toHaveBeenCalled();
  });

  it("copies the link where there is no share sheet, or it fails", async () => {
    const writeText = vi.fn(async () => {});
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    expect(await shareLink(url)).toBe("copied");
    const share = async () => {
      throw new DOMException("no", "NotAllowedError");
    };
    vi.stubGlobal("navigator", { share, clipboard: { writeText } });
    expect(await shareLink(url)).toBe("copied");
    expect(writeText).toHaveBeenCalledTimes(2);
  });

  it("shows the link to copy by hand where neither works", async () => {
    vi.stubGlobal("navigator", {});
    expect(await shareLink(url)).toBe("manual");
  });
});

describe("ShareListView", () => {
  const view = (over: Partial<React.ComponentProps<typeof ShareListView>> = {}) =>
    html(<ShareListView listName="Want to try" state="idle" url="https://x.test/l" shared={5} total={5} onShare={noop} {...over} />);

  it("names the list it shares, and says who will see it once copied", () => {
    expect(view()).toMatch(/<button[^>]*aria-label="Share this list: Want to try"[^>]*>.*Share this list<\/button>/);
    expect(text(view({ state: "copied" }))).toContain("Link copied. Anyone who has it can see these 5 places.");
    expect(text(view({ state: "copied", shared: 1, total: 1 }))).toContain("can see this 1 place.");
  });

  it("says before sharing when the link will hold only the newest places", () => {
    // Review finding: with a phone's share sheet nobody was told the rest were left out.
    for (const state of ["idle", "shared", "copied"] as const) {
      expect(text(view({ state, shared: 30, total: 42 }))).toContain("A link holds your newest 30 of these 42 places.");
    }
    expect(text(view())).not.toContain("newest");
  });

  it("shows the link in a field to copy by hand", () => {
    expect(view({ state: "manual" })).toMatch(/<input[^>]*readOnly=""[^>]*value="https:\/\/x\.test\/l"/i);
  });

  it("is offered on a list that has places, not on an empty one", () => {
    const place = { ...PLACE, list: "want" as const, at: 1 };
    const out = html(<SavedListsView places={[place]} left={[]} problem={null} onLeave={noop} onUndo={noop} />);
    expect(out.match(/Share this list<\/button>/g)).toHaveLength(1);
  });
});

describe("SharedListView", () => {
  const view = (over: Partial<React.ComponentProps<typeof SharedListView>> = {}) =>
    html(<SharedListView state={{ kind: "ready", list: "want", places: [PLACE], missing: 0 }} added={null} retrying={false} onAddAll={noop} onRetry={noop} {...over} />);

  it("shows each place with its rating and the save buttons, and a button to add them all", () => {
    const out = view();
    expect(text(out)).toContain("1 place to try");
    expect(out).toContain('href="/place/osm:node/1"');
    expect(text(out)).toContain("Hours are on this place's page"); // the open or closed line (decision F.35)
    expect(text(out)).toContain("4.5 out of 5 from 4 ratings by bostonbites visitors");
    expect(out).toContain('aria-label="Been: Sorelle"');
    expect(out).toMatch(/<button[^>]*>Add all to Want to try<\/button>/);
  });

  it("says what the other list is", () => {
    const state = { kind: "ready", list: "been", places: [PLACE, { ...PLACE, key: "a:2" }], missing: 0 } as const;
    expect(text(view({ state: { ...state, places: [...state.places] } }))).toContain("2 places they've been to");
  });

  it("says how many places bostonbites no longer lists", () => {
    const state = (missing: number) => ({ kind: "ready" as const, list: "want" as const, places: [PLACE], missing });
    expect(text(view({ state: state(1) }))).toContain("1 more place in this list isn't on bostonbites any more.");
    expect(text(view({ state: state(3) }))).toContain("3 more places in this list aren't on bostonbites any more.");
    expect(text(view())).not.toContain("any more");
  });

  it("says when none of the places are listed any more, with nothing to add", () => {
    const out = view({ state: { kind: "ready", list: "want", places: [], missing: 2 } });
    expect(text(out)).toContain("None of the places in this list are on bostonbites any more.");
    expect(out).not.toContain("Add all");
  });

  it.each([
    [{ outcome: "saved" as const, added: 2 }, "Added 2 places."],
    [{ outcome: "saved" as const, added: 1 }, "Added 1 place."],
    [{ outcome: "saved" as const, added: 0 }, "They're all in your lists already."],
    [{ outcome: "full" as const, added: 1 }, "Added 1 place. Your lists hold 500 places, the most they can."],
    [{ outcome: "off" as const, added: 0 }, "This browser isn't keeping data for sites"],
  ])("after adding (%j) says %j", (added, words) => {
    expect(text(view({ added }))).toContain(words);
  });

  it("says when a link has no list in it, and offers another try when the places can't be read", () => {
    expect(text(view({ state: { kind: "none" } }))).toContain("This link has no places in it.");
    const failed = { kind: "failed", message: "Couldn't reach bostonbites." } as const;
    expect(text(view({ state: failed }))).toContain("Couldn't reach bostonbites.");
    expect(view({ state: failed })).toMatch(/<button[^>]*aria-disabled="false"[^>]*>Try again<\/button>/);
  });

  it("keeps the button in place while it tries again, so focus isn't lost", () => {
    const failed = { kind: "failed", message: "Couldn't reach bostonbites." } as const;
    expect(view({ state: failed, retrying: true })).toMatch(/<button[^>]*aria-disabled="true"[^>]*>Trying again…<\/button>/);
  });

  it("has words to read out for each outcome, and none while waiting", () => {
    expect(spoken({ kind: "loading" })).toBe("");
    expect(spoken({ kind: "ready", list: "want", places: [PLACE], missing: 0 })).toBe("1 place to try");
    expect(spoken({ kind: "ready", list: "want", places: [], missing: 2 })).toBe(
      "None of the places in this list are on bostonbites any more.",
    );
    expect(spoken({ kind: "none" })).toContain("This link has no places in it.");
    expect(spoken({ kind: "failed", message: "Couldn't reach bostonbites." })).toBe("Couldn't reach bostonbites.");
  });
});

describe("the shared list page", () => {
  it("is the same page for every list, out of search engines, and says what it needs", () => {
    const out = html(<ListPage />);
    expect(out).toMatch(/<h1[^>]*>A shared list<\/h1>/);
    expect(out).toMatch(/<noscript>.*JavaScript.*<\/noscript>/);
    expect(metadata.robots).toEqual({ index: false });
  });

  it("doesn't guess before the browser has read the link", () => {
    expect(text(html(<SharedList />))).toContain("Loading the list");
  });
});
