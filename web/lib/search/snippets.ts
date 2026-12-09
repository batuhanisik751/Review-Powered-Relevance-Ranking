import { normalize } from "./normalize";
import { STOPWORDS } from "./stopwords";
import type { Snippet } from "./types";

export const SNIPPET_CHARS = 300;
const MIN_TERM_LETTERS = 3;
const LEAD_CHARS = 60; // text kept before the first highlight when the snippet is cut

// Words in the text: letters, marks and digits, with apostrophes inside ("Peet's").
const WORD = /[\p{L}\p{M}\p{N}]+(?:['’][\p{L}\p{M}\p{N}]+)*/gu;

function terms(matchText: string): string[] {
  return [
    ...new Set(
      normalize(matchText)
        .split(" ")
        .filter((t) => t.length >= MIN_TERM_LETTERS && !STOPWORDS.has(t)),
    ),
  ];
}

/** Moves i off the second half of a UTF-16 surrogate pair, so a cut never splits one. */
function safe(text: string, i: number): number {
  const code = text.charCodeAt(i);
  return code >= 0xdc00 && code <= 0xdfff ? i + 1 : i;
}

/**
 * The text (cut to SNIPPET_CHARS around the first match) with the words that start with
 * a query term marked, ignoring case and accents. Offsets are [start, end) in the
 * returned text, in UTF-16 code units (JavaScript string indexes).
 */
export function highlightSnippet(
  text: string,
  matchText: string,
): Pick<Snippet, "text" | "highlights"> {
  const wanted = terms(matchText);
  const marks: [number, number][] = [];
  if (wanted.length > 0) {
    for (const m of text.matchAll(WORD)) {
      const word = normalize(m[0]);
      if (wanted.some((t) => word.startsWith(t))) marks.push([m.index, m.index + m[0].length]);
    }
  }
  if (text.length <= SNIPPET_CHARS) return { text, highlights: marks };

  // Room for an ellipsis on each side.
  const room = SNIPPET_CHARS - 2;
  let start = marks.length ? Math.max(0, marks[0][0] - LEAD_CHARS) : 0;
  start = Math.min(start, text.length - room);
  if (start > 0) {
    const space = text.indexOf(" ", start);
    if (space !== -1 && space < (marks[0]?.[0] ?? start + room)) start = space + 1;
  }
  start = safe(text, start);
  let end = Math.min(text.length, start + room);
  if (end < text.length) {
    const space = text.lastIndexOf(" ", end);
    if (space > start) end = space;
  }
  end = safe(text, end);
  const before = start > 0 ? "…" : "";
  const after = end < text.length ? "…" : "";
  const shift = before.length - start;
  return {
    text: before + text.slice(start, end) + after,
    highlights: marks
      .filter(([a, b]) => a >= start && b <= end)
      .map(([a, b]) => [a + shift, b + shift]),
  };
}
