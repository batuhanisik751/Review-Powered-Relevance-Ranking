import { formatList, sourceName } from "@/lib/site/format";

/** "Listed in OpenStreetMap and Overture Maps Places." */
export function SourceList({ sources }: { sources: string[] }) {
  if (sources.length === 0) return null;
  return <p className="text-xs text-muted">Listed in {formatList(sources.map(sourceName))}.</p>;
}
