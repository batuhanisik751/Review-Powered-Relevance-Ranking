// Small formatting helpers the pages share.

import sourcesJson from "../../../config/sources.json";

const NAMES: Record<string, string> = Object.fromEntries(
  sourcesJson.sources.map((s) => [s.id, s.name]),
);

/** A source's display name, as config/sources.json gives it; the id if it isn't listed. */
export function sourceName(id: string): string {
  return NAMES[id] ?? id;
}

const DAY = new Intl.DateTimeFormat("en-US", {
  timeZone: "UTC",
  month: "short",
  day: "numeric",
  year: "numeric",
});

/** "2026-11-18" -> "Nov 18, 2026". Read and written in UTC, so the day never shifts. */
export function formatDay(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (!m) return iso;
  return DAY.format(new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))));
}
