import { describe, expect, it } from "vitest";

import { normalize } from "./normalize";
import { highlightSnippet, SNIPPET_CHARS } from "./snippets";

const marked = (s: { text: string; highlights: [number, number][] }) =>
  s.highlights.map(([a, b]) => s.text.slice(a, b));

describe("highlightSnippet", () => {
  it("highlights are word prefixes", () => {
    const s = highlightSnippet("Vegan burgers, VEGANISM and the Café on Peet's corner.", "vegan cafe the peets");
    expect(marked(s)).toEqual(["Vegan", "VEGANISM", "Café", "Peet's"]);
    // Inside a word is not a prefix; stopwords and short terms are skipped.
    expect(marked(highlightSnippet("Nonvegan options in a cafe", "vegan in a"))).toEqual([]);
  });

  it("long text is cut around the first match", () => {
    const filler = "Lorem ipsum dolor sit amet. ".repeat(30);
    const text = `${filler}The dumplings here are famous. ${filler}`;
    const s = highlightSnippet(text, "dumplings");
    expect(s.text.length).toBeLessThanOrEqual(SNIPPET_CHARS);
    expect(s.text.startsWith("…")).toBe(true);
    expect(s.text.endsWith("…")).toBe(true);
    expect(marked(s)).toEqual(["dumplings"]);
  });

  it("long text with no match keeps its start", () => {
    const text = "word ".repeat(200);
    const s = highlightSnippet(text, "pizza");
    expect(s.text.startsWith("word")).toBe(true);
    expect(s.text.length).toBeLessThanOrEqual(SNIPPET_CHARS);
    expect(s.highlights).toEqual([]);
  });

  it("cutting never splits an emoji", () => {
    const text = "🍜".repeat(400) + " ramen";
    const s = highlightSnippet(text, "ramen");
    expect(s.text.length).toBeLessThanOrEqual(SNIPPET_CHARS);
    expect(s.text.isWellFormed()).toBe(true);
    for (const word of marked(s)) expect(normalize(word)).toBe("ramen");
  });
});
