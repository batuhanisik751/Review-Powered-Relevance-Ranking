import { TablerIcon } from "@/components/icons/TablerIcon";
import { LinkPending } from "@/components/site/LinkPending";
import { SiteLink } from "@/components/site/SiteLink";
import { featureLabel } from "@/lib/site/format";
import { type FiltersOn, searchPath, toggled } from "@/lib/site/search-path";

/** The features to filter by, in the order shown: what a place offers, then what it serves. */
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
  on: FiltersOn; // the filters on now
  formId: string; // the search box's form: a new search keeps the filters
  /** Filters the results in place, for a location search: its position can't go in a link. */
  onChange?: (next: FiltersOn) => void;
  busy?: boolean; // with onChange: a search is under way
  holiday?: boolean; // today is one, so hours may differ (decision F.37)
};

const PILL = "inline-flex items-center gap-1 rounded-full border px-3 py-1 text-sm no-underline";
const OFF = `${PILL} border-field text-ink hover:border-accent hover:text-accent-text`;
const ON = `${PILL} border-accent bg-accent text-page`;
const WAITING = "has-[[data-pending]]:opacity-60 aria-disabled:cursor-wait aria-disabled:opacity-60";

/**
 * Filters: open now (decision F.36), then each feature (F.30). Each is a plain link to the same
 * search with its filter on or off, so they work without JavaScript, and a filtered search can be
 * shared or gone back from. With `onChange` they are buttons instead.
 */
export function FilterBar({ q, city, on, formId, onChange, busy, holiday }: Props) {
  const control = (label: string, next: FiltersOn, state?: boolean) => {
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
        href={searchPath({ q, city, ...next })}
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
        Filters
      </p>
      <ul className="flex flex-wrap gap-2">
        <li>{control("Open now", { ...on, open: !on.open }, on.open)}</li>
        {FILTERS.map((f) => (
          <li key={f}>{control(featureLabel(f), { ...on, has: toggled(on.has, f) }, on.has.includes(f))}</li>
        ))}
        {on.has.length + Number(on.open) > 1 && <li>{control("Clear filters", { has: [], open: false })}</li>}
      </ul>
      {on.open && (
        <p className="text-xs text-muted">
          Only places listed as open right now. Most places have no hours listed, so some open places are missing here.
          {holiday && " Today is a holiday, so hours may differ."}
        </p>
      )}
      {on.has.length > 0 && (
        <p className="text-xs text-muted">
          OpenStreetMap doesn&apos;t list features for every place, so some places that fit may be hidden.
        </p>
      )}
      {/* In the order searchPath writes them, so a search has one address. */}
      {on.has.length > 0 && <input type="hidden" form={formId} name="has" value={on.has.join(",")} />}
      {on.open && <input type="hidden" form={formId} name="open" value="now" />}
    </div>
  );
}
