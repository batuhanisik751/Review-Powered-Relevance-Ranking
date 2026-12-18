import { SiteLink } from "@/components/site/SiteLink";

import type { Scoring, ScoreParts } from "@/lib/search/types";
import { relevanceOf } from "@/lib/site/relevance";

/** The result's relevance out of 100 and the parts that count in its search, in words
 *  (decision F.24). With only the description counting, the line says so instead of a list. */
export function Relevance({ result, scoring }: { result: { score: number; scoreParts: ScoreParts }; scoring: Scoring }) {
  const r = relevanceOf(result, scoring);
  const parts: [string, number][] = [["Description match", r.description]];
  if (r.distance !== null) parts.push(["Distance", r.distance]);
  if (r.features !== null) parts.push(["Features", r.features]);
  const alone = parts.length === 1;
  return (
    <div className="space-y-0.5 text-sm">
      <p>
        <span className="font-semibold text-ink tabular-nums">
          Relevance {r.overall} / 100
        </span>
        {alone && <span className="text-muted">, from how well the description matches</span>}
      </p>
      {!alone && (
        <ul className="flex flex-wrap gap-x-4 text-muted tabular-nums">
          {parts.map(([label, value]) => (
            <li key={label}>
              {label} {value}
            </li>
          ))}
        </ul>
      )}
      <p className="text-xs">
        <SiteLink href="/how-it-works#relevance-score">What this score means</SiteLink>
      </p>
    </div>
  );
}
