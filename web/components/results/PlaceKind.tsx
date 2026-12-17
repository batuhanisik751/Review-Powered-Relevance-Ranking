import { TablerIcon } from "@/components/icons/TablerIcon";
import { googleMapsUrl } from "@/lib/site/google-maps";
import { type Kind, KINDS } from "@/lib/site/kind";

/** The place's picture: its kind's icon on its kind's color (decision F.21). Decoration only,
 *  so screen readers skip it; the kind chip says the same in words. */
export function PlaceTile({ kind, large = false }: { kind: Kind; large?: boolean }) {
  const k = KINDS[kind];
  return (
    <div
      data-kind-color={k.color}
      aria-hidden="true"
      className={`kind-tile grid shrink-0 place-items-center rounded-xl ${large ? "h-20 w-20" : "h-14 w-14"}`}
    >
      <TablerIcon name={k.icon} size={large ? 36 : 26} />
    </div>
  );
}

/** The kind in words, with a dot of its color; the words stay in the text color. */
export function KindChip({ kind }: { kind: Kind }) {
  const k = KINDS[kind];
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-field px-2 py-0.5 text-xs text-ink">
      <span data-kind-color={k.color} aria-hidden="true" className="kind-dot h-2 w-2 rounded-full" />
      {k.label}
    </span>
  );
}

/** "See on Google Maps": opens Google's own page for the place, with its rating, photos and
 *  reviews, in a new tab (decision F.20). A plain link: no key, no request from the site. */
export function GoogleMapsLink({ name, address }: { name: string; address: string | null | undefined }) {
  return (
    <a
      href={googleMapsUrl(name, address)}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex items-center gap-1 rounded border border-field px-2 py-0.5 text-xs text-accent-text no-underline hover:border-accent hover:underline"
    >
      <TablerIcon name="map-pin" size={14} />
      See on Google Maps
      <span className="sr-only">: {name}, opens in a new tab</span>
    </a>
  );
}
