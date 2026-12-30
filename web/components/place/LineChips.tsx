import type { Line } from "@/lib/search/types";

/** The T's lines in words, each with a dot of its color. The dot is drawn, not styled, so the
 *  colors stay in config/stations.json; a thin ring keeps the dark ones visible at night. */
export function LineChips({ lines }: { lines: Line[] }) {
  return lines.map(({ name, color }) => (
    <span
      key={name}
      className="inline-flex items-center gap-1.5 rounded-full border border-field px-2 py-0.5 text-xs whitespace-nowrap text-ink"
    >
      <svg aria-hidden="true" width="10" height="10" viewBox="0 0 10 10" className="shrink-0">
        <circle cx="5" cy="5" r="4.5" fill={color} stroke="currentColor" strokeOpacity="0.5" strokeWidth="1" />
      </svg>
      {name}
    </span>
  ));
}
