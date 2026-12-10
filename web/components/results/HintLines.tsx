import type { SiteSearch } from "@/lib/site/data";
import { HINT_COPY, outsideCityCopy } from "@/lib/site/copy";

/** One plain line per hint the API gave about how the answer was made. */
export function HintLines({ res }: { res: SiteSearch }) {
  if (res.hints.length === 0) return null;
  const city = res.supportedCities.find((c) => c.slug === res.parsed.city)?.name ?? "the default city";
  return (
    <ul className="space-y-1 text-sm text-muted">
      {res.hints.map((h) => (
        <li key={h}>{h === "location_outside_city" ? outsideCityCopy(city) : HINT_COPY[h]}</li>
      ))}
    </ul>
  );
}
