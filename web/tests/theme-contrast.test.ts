import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

// The Harbor theme's colors, read from the stylesheet itself (decision F.16), checked against
// WCAG 2.2: text 4.5:1 (body text 7:1), and 3:1 for the outlines of controls and the focus ring
// (1.4.11). Day and night both.
const CSS = readFileSync(path.join(__dirname, "..", "app", "globals.css"), "utf8");

/** The text of the first block whose selector is `selector`. */
function block(selector: string): string {
  const start = CSS.indexOf(`${selector} {`);
  expect(start, `no "${selector} {" block in globals.css`).toBeGreaterThanOrEqual(0);
  return CSS.slice(start, CSS.indexOf("}", start));
}

/** The --bb-* colors that block declares. */
function tokens(selector: string): Record<string, string> {
  return Object.fromEntries([...block(selector).matchAll(/--bb-([a-z-]+):\s*(#[0-9a-fA-F]{6})/g)].map((m) => [m[1], m[2]]));
}

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

const DAY = tokens(":root");
const NIGHT = tokens(':root[data-theme="dark"]');
const NIGHT_BY_SYSTEM = tokens(':root:not([data-theme="light"])');

// [foreground, background, minimum]
const PAIRS: [string, string, number][] = [
  ["ink", "page", 7],
  ["ink", "panel", 7],
  ["muted", "page", 4.5],
  ["muted", "panel", 4.5],
  ["accent-text", "page", 4.5],
  ["accent-text", "panel", 4.5],
  ["match", "page", 4.5],
  ["match", "panel", 4.5],
  ["page", "accent", 4.5], // text on a filled button or a map pin
  ["field", "page", 3], // outlines of the search box, buttons and chips
  ["field", "panel", 3],
  ["accent", "page", 3], // the focus ring
  ["chart-site", "page", 3],
  ["chart-base", "page", 3],
];

describe.each([
  ["day", DAY],
  ["night", NIGHT],
])("the %s colors", (_, theme) => {
  it("declare every color the pairs need", () => {
    for (const [fg, bg] of PAIRS) {
      expect(theme[fg], fg).toMatch(/^#/);
      expect(theme[bg], bg).toMatch(/^#/);
    }
  });

  it.each(PAIRS)("%s on %s is at least %d:1", (fg, bg, min) => {
    expect(contrast(theme[fg], theme[bg])).toBeGreaterThanOrEqual(min);
  });
});

// Picture tiles by kind of place (decision F.21): the icon on its tile is a graphic, so 3:1.
// The tile itself is decoration (the kind is in words beside it), and the five tile colors were
// checked with the dataviz validator (all pairs apart for normal vision, by day and at night).
const KIND_COLORS = ["restaurant", "cafe", "sweets", "bar", "pizza"];

describe.each([
  ["day", DAY],
  ["night", NIGHT],
])("the %s kind colors", (_, theme) => {
  it.each(KIND_COLORS)("the %s icon stands out on its tile, at least 3:1", (kind) => {
    expect(theme[`kind-${kind}`], kind).toMatch(/^#/);
    expect(contrast(theme[`kind-${kind}-on`], theme[`kind-${kind}`])).toBeGreaterThanOrEqual(3);
  });

  // Result cards tinted by kind (decision F.22): everything a card shows stays as readable on its
  // tint as on the page.
  const ON_TINT: [string, number][] = [
    ["ink", 7],
    ["muted", 4.5],
    ["accent-text", 4.5],
    ["match", 4.5],
    ["field", 3],
    ["accent", 3],
  ];
  it.each(KIND_COLORS.flatMap((kind) => ON_TINT.map(([fg, min]) => [kind, fg, min] as const)))(
    "on the %s card tint, %s is at least %d:1",
    (kind, fg, min) => {
      expect(theme[`kind-${kind}-tint`], `kind-${kind}-tint`).toMatch(/^#/);
      expect(contrast(theme[fg], theme[`kind-${kind}-tint`])).toBeGreaterThanOrEqual(min);
    },
  );
});

// The harbor band (decision F.23): the header on every page and the home page's search. Inside it
// the `.band` block swaps the page's colors for the band's, so these are what a visitor reads
// there; the search box keeps the page's own text colors on its panel.
const BAND_PAIRS: [string, string, number][] = [
  ["band-ink", "band", 7],
  ["band-muted", "band", 4.5],
  ["band-accent-text", "band", 4.5],
  ["band", "band-accent", 4.5], // text on the Search button
  ["band", "band-accent-text", 4.5], // the same button, hovered
  ["band-accent", "band", 3], // the focus ring and the button's edge
  ["band-field", "band", 3], // outlines of the night mode button and the search box
  ["band-input-ink", "panel", 7],
  ["band-input-muted", "panel", 4.5],
];

describe.each([
  ["day", DAY],
  ["night", NIGHT],
])("the %s band colors", (_, theme) => {
  it.each(BAND_PAIRS)("%s on %s is at least %d:1", (fg, bg, min) => {
    expect(theme[fg], fg).toMatch(/^#/);
    expect(theme[bg], bg).toMatch(/^#/);
    expect(contrast(theme[fg], theme[bg])).toBeGreaterThanOrEqual(min);
  });

  it("keeps the search box's text as it is everywhere else", () => {
    expect(theme["band-input-ink"]).toBe(theme.ink);
    expect(theme["band-input-muted"]).toBe(theme.muted);
  });
});

describe("the band in the stylesheet", () => {
  it("swaps each page color for the band's", () => {
    const band = block(".band");
    expect(band).toContain("--bb-page: var(--bb-band);");
    for (const t of ["ink", "muted", "accent", "accent-text", "field", "rule"]) {
      expect(band).toContain(`--bb-${t}: var(--bb-band-${t});`);
    }
  });

  it("gives the search box its own text colors back", () => {
    const field = block(".band :is(input, select)");
    expect(field).toContain("--bb-ink: var(--bb-band-input-ink);");
    expect(field).toContain("--bb-muted: var(--bb-band-input-muted);");
  });

  it("has rules read colors only through --bb-*, so the band's swap reaches all of them", () => {
    // A --color-* variable is worked out once, at the root, so a rule using one would keep the
    // page's color inside the band: the focus ring would be the page's blue on the band's blue.
    expect(CSS).not.toContain("var(--color-");
  });

  it("outlines each result card in its kind's color, so it stands out on the sky-blue page", () => {
    expect(block(".kind-card")).toMatch(/border: 1px solid color-mix\(in srgb, var\(--kind\)/);
    for (const kind of KIND_COLORS) {
      expect(block(`.kind-card[data-kind-color="${kind}"]`)).toContain(`--kind: var(--bb-kind-${kind});`);
    }
  });
});

// Visitor rating stars (decision F.25): a picture beside the words that give the average, so
// 3:1 as a graphic, on the page, the panel and every result card tint.
describe.each([
  ["day", DAY],
  ["night", NIGHT],
])("the %s star color", (_, theme) => {
  it.each(["page", "panel", ...KIND_COLORS.map((k) => `kind-${k}-tint`)])("stands out on %s, at least 3:1", (bg) => {
    expect(theme.star, "star").toMatch(/^#/);
    expect(contrast(theme.star, theme[bg])).toBeGreaterThanOrEqual(3);
  });
});

describe("night mode in the stylesheet", () => {
  it("is the same colors whether the button or the system asked for it", () => {
    expect(NIGHT_BY_SYSTEM).toEqual(NIGHT);
  });

  it("follows the system only while no choice is saved", () => {
    expect(CSS).toMatch(/@media \(prefers-color-scheme: dark\)\s*{\s*:root:not\(\[data-theme="light"\]\)/);
  });

  it("tells the browser which scheme each one is, for its own controls and scrollbars", () => {
    expect(block(":root")).toContain("color-scheme: light");
    expect(block(':root[data-theme="dark"]')).toContain("color-scheme: dark");
    expect(block(':root:not([data-theme="light"])')).toContain("color-scheme: dark");
  });
});
