import { attributeLabel } from "@/lib/site/format";

const OTHERS = 4; // attributes shown besides the ones the query asked for

/** The attributes the query asked for that the place has (filled), then up to 4 others. */
export function Chips({ attributes, asked }: { attributes: string[]; asked: string[] }) {
  const wanted = attributes.filter((a) => asked.includes(a));
  const rest = attributes.filter((a) => !asked.includes(a)).slice(0, OTHERS);
  if (wanted.length + rest.length === 0) return null;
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
      {rest.map((a) => (
        <li key={a} className="rounded-full border border-field px-2 py-0.5 text-xs text-muted">
          {attributeLabel(a)}
        </li>
      ))}
    </ul>
  );
}
