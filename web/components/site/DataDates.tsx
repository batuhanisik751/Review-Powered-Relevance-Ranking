import { formatDay, sourceName } from "@/lib/site/format";

/** Each source's "data as of" date: one date for all would misstate the older ones. */
export function DataDates({ dates }: { dates: Record<string, string> }) {
  const entries = Object.entries(dates).sort(([a], [b]) => sourceName(a).localeCompare(sourceName(b)));
  if (entries.length === 0) return null;
  return (
    <p>
      Data as of{" "}
      {entries.map(([id, day], i) => (
        <span key={id}>
          {i > 0 ? "; " : ""}
          {sourceName(id)}: {formatDay(day)}
        </span>
      ))}
    </p>
  );
}
