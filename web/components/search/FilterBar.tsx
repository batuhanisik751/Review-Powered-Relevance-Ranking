import { TablerIcon } from "@/components/icons/TablerIcon";
import { LinkPending } from "@/components/site/LinkPending";
import { SiteLink } from "@/components/site/SiteLink";
import { featureLabel } from "@/lib/site/format";
import { searchPath, toggled } from "@/lib/site/search-path";

/** The filters, in the order shown: what a place offers, then what it serves. */
export const FILTERS = [
  "outdoor_seating",
  "takeout",
  "delivery",
  "wheelchair",
  "wifi",
  "vegetarian",
  "vegan",
  "gluten_free",
];

type Props = {
  q: string;
  city?: string;
  on: string[]; // the filters on now
  formId: string; // the search box's form: a new search keeps the filters
  /** Filters the results in place, for a location search: its position can't go in a link. */
  onChange?: (next: string[]) => void;
  busy?: boolean; // with onChange: a search is under way
};

const PILL = "inline-flex items-center gap-1 rounded-full border px-3 py-1 text-sm no-underline";
const OFF = `${PILL} border-field text-ink hover:border-accent hover:text-accent-text`;
const ON = `${PILL} border-accent bg-accent text-page`;
const WAITING = "has-[[data-pending]]:opacity-60 aria-disabled:cursor-wait aria-disabled:opacity-60";

/**
 * "Only show places with": a filter for each feature (decision F.30). Each is a plain link to the
 * same search with its filter on or off, so they work without JavaScript, and a filtered search
 * can be shared or gone back from. With `onChange` they are buttons instead.
 */
export function FilterBar({ q, city, on, formId, onChange, busy }: Props) {
  const control = (label: string, next: string[], state?: boolean) => {
    const style = state === undefined ? "inline-block px-1 py-1 text-sm underline" : state ? ON : OFF;
    const inside = (
      <>
        {state && <TablerIcon name="check" size={14} />}
        {label}
      </>
    );
    return onChange ? (
      <button
        type="button"
        aria-pressed={state}
        aria-disabled={busy || undefined}
        onClick={(e) => {
          if (busy) return;
          // "Clear filters" goes away once pressed: the keyboard goes to the group, not nowhere.
          if (state === undefined) e.currentTarget.closest<HTMLElement>("[role=group]")?.focus();
          onChange(next);
        }}
        className={`${style} ${WAITING}`}
      >
        {inside}
      </button>
    ) : (
      <SiteLink
        href={searchPath({ q, city, has: next })}
        aria-label={state ? `${label}, on` : undefined}
        rel="nofollow"
        scroll={false} // the buttons stay under the finger that pressed one
        className={`${style} ${WAITING}`}
      >
        {inside}
        <LinkPending />
      </SiteLink>
    );
  };
  return (
    <div role="group" aria-labelledby="filters" tabIndex={onChange ? -1 : undefined} className="space-y-2">
      <p id="filters" className="text-sm text-muted">
        Only show places with
      </p>
      <ul className="flex flex-wrap gap-2">
        {FILTERS.map((f) => (
          <li key={f}>{control(featureLabel(f), toggled(on, f), on.includes(f))}</li>
        ))}
        {on.length > 1 && <li>{control("Clear filters", [])}</li>}
      </ul>
      {on.length > 0 && (
        <>
          <p className="text-xs text-muted">
            OpenStreetMap doesn&apos;t list features for every place, so some places that fit may be hidden.
          </p>
          <input type="hidden" form={formId} name="has" value={on.join(",")} />
        </>
      )}
    </div>
  );
}
