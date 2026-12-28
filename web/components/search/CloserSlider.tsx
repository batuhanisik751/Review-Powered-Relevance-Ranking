"use client";

import type { Prefer } from "@/lib/search/types";

/** The slider's stops, from the usual ranking to the nearest matches (decision F.39). */
export const STOPS: { label: string; note: string; prefer?: Prefer }[] = [
  { label: "Best match", note: "Move it toward Closest to put nearby places first. That uses your location." },
  { label: "Some of both", note: "Nearby places count more, and good matches farther away still show.", prefer: "balanced" },
  { label: "Closest", note: "Nearby places first. Ones that match much less well are left out.", prefer: "closest" },
];
const OUTSIDE = "Your location is outside the area search covers, so no place is close to you.";

type Props = {
  stop: number; // an index into STOPS
  onChange: (stop: number) => void;
  outside: boolean; // the visitor is outside the covered area: distance can't help
};

/** "What matters to you": how much being close counts beside the best match. */
export function CloserSlider({ stop, onChange, outside }: Props) {
  const shown = outside ? 0 : stop;
  return (
    <div className="space-y-1">
      <label htmlFor="closer" className="text-sm text-muted">
        What matters to you
      </label>
      <div className="flex max-w-md items-center gap-3 text-sm">
        <span aria-hidden="true">Best match</span>
        <input
          id="closer"
          type="range"
          min={0}
          max={STOPS.length - 1}
          step={1}
          value={shown}
          onChange={(e) => !outside && onChange(Number(e.target.value))}
          aria-valuetext={STOPS[shown].label}
          aria-describedby="closer-note"
          aria-disabled={outside || undefined}
          className="h-6 min-w-0 flex-1 cursor-pointer accent-accent"
        />
        <span aria-hidden="true">Closest</span>
      </div>
      <p id="closer-note" className="text-xs text-muted">
        {outside ? OUTSIDE : STOPS[stop].note}
      </p>
    </div>
  );
}
