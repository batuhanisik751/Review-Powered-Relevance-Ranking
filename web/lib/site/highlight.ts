export type Segment = { text: string; marked: boolean };

/**
 * The text cut into plain and marked runs. Spans ([start, end) offsets) are clamped to the
 * text, merged where they overlap or touch, and dropped when empty, so the runs cover the
 * text exactly once.
 */
export function highlightSegments(text: string, highlights: [number, number][]): Segment[] {
  if (text === "") return [];
  const spans = highlights
    .map(([s, e]): [number, number] => [Math.max(0, s), Math.min(text.length, e)])
    .filter(([s, e]) => e > s)
    .sort((a, b) => a[0] - b[0]);
  const merged: [number, number][] = [];
  for (const [s, e] of spans) {
    const last = merged.at(-1);
    if (last && s <= last[1]) last[1] = Math.max(last[1], e);
    else merged.push([s, e]);
  }
  const out: Segment[] = [];
  let at = 0;
  for (const [s, e] of merged) {
    if (s > at) out.push({ text: text.slice(at, s), marked: false });
    out.push({ text: text.slice(s, e), marked: true });
    at = e;
  }
  if (at < text.length) out.push({ text: text.slice(at), marked: false });
  return out;
}
