import type { MissingStatus } from "@/lib/search/types";
import { attributeLabel, missingLabel } from "@/lib/site/format";

const OTHERS = 4; // attributes shown besides the ones the query asked for

type Props = { attributes: string[]; asked: string[]; missing: Record<string, MissingStatus> };

/** The attributes the query asked for that the place has (filled), those it lacks (dashed, saying
 *  whether its data says no or says nothing; decision F.28), then up to 4 others it has. */
export function Chips({ attributes, asked, missing }: Props) {
  const wanted = attributes.filter((a) => asked.includes(a));
  const lacking = Object.entries(missing);
  const rest = attributes.filter((a) => !asked.includes(a)).slice(0, OTHERS);
  if (wanted.length + lacking.length + rest.length === 0) return null;
  return (
    <ul className="flex flex-wrap gap-1.5" aria-label="Attributes">
      {wanted.map((a) => (
        <li
          key={a}
          data-asked="true"
          className="rounded-full border border-accent bg-accent px-2 py-0.5 text-xs font-medium text-page"
        >
          {attributeLabel(a)}
          <span className="sr-only">, as you asked</span>
        </li>
      ))}
      {lacking.map(([a, status]) => (
        <li
          key={a}
          data-missing="true"
          className="rounded-full border border-dashed border-field px-2 py-0.5 text-xs text-ink"
        >
          {missingLabel(a, status)}
        </li>
      ))}
      {rest.map((a) => (
        <li key={a} className="rounded-full border border-field px-2 py-0.5 text-xs text-muted">
          {attributeLabel(a)}
        </li>
      ))}
    </ul>
  );
}
