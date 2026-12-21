import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { SaveButtons, SaveButtonsView } from "./SaveButtons";

// "Want to try" and "Been" (decision F.26): two toggles, a place in one list at most.

const html = (node: React.ReactNode) => renderToStaticMarkup(<>{node}</>);
const text = (out: string) => out.replace(/<[^>]+>/g, "");
const noop = () => {};
const view = (over: Partial<React.ComponentProps<typeof SaveButtonsView>> = {}) =>
  html(<SaveButtonsView name="Sorelle" list={null} problem={null} onPress={noop} {...over} />);

describe("SaveButtonsView", () => {
  it('has a "Want to try" and a "Been" button, each naming the place for screen readers', () => {
    const out = view();
    // The visible words start each name (WCAG 2.5.3).
    expect(out).toMatch(/<button[^>]*aria-label="Want to try: Sorelle"[^>]*>.*?Want to try<\/button>/);
    expect(out).toMatch(/<button[^>]*aria-label="Been: Sorelle"[^>]*>.*?Been<\/button>/);
  });

  it("presses the button of the list the place is in, and only that one", () => {
    const pressed = (out: string) => [...out.matchAll(/aria-pressed="(\w+)"/g)].map((m) => m[1]);
    expect(pressed(view({ list: "want" }))).toEqual(["true", "false"]);
    expect(pressed(view({ list: "been" }))).toEqual(["false", "true"]);
  });

  it("keeps its space but stays out of sight until it works, and takes none without scripts", () => {
    // Review finding: a press before scripts loaded did nothing, and saved places looked unsaved.
    const out = view({ list: undefined });
    expect(out).not.toMatch(/ aria-pressed="/);
    expect(out.match(/<button[^>]*class="js-only invisible /g)).toHaveLength(2);
    expect(view()).not.toContain("invisible");
  });

  it("says why a place wasn't saved, in a live region", () => {
    expect(view({ problem: "off" })).toMatch(/role="status"/);
    expect(text(view({ problem: "off" }))).toContain("This browser isn&#x27;t keeping data for sites, so it wasn&#x27;t saved.");
    expect(text(view({ problem: "full" }))).toContain("Your lists hold 500 places, the most they can. Remove one first.");
    expect(text(view())).toBe("Want to tryBeen");
  });
});

describe("SaveButtons", () => {
  it("renders its buttons in the server's HTML, so nothing moves when scripts load", () => {
    const place = { key: "osm:node/1", name: "Sorelle", categories: ["cafe"], address: null };
    const out = html(<SaveButtons place={place} />);
    expect(out.match(/<button/g)).toHaveLength(2);
    expect(out).not.toMatch(/ aria-pressed="/);
  });
});
