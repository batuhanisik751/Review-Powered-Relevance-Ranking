import { SiteLink } from "@/components/site/SiteLink";

import { type AreaKind, areaPath, areasOf } from "@/lib/site/areas";
import { placeCount } from "@/lib/site/format";

const GROUPS: { kind: AreaKind; title: string; note?: string }[] = [
  { kind: "neighborhood", title: "Boston's neighborhoods" },
  {
    kind: "town",
    title: "Cities and towns around Boston",
    note: "The site covers only part of most of these, so some of their places may be missing.",
  },
];

/** Every neighborhood and town with a page, A to Z, and how many places each has (`counts`; null
 *  while they can't be read). */
export function AreaIndex({ counts }: { counts: Record<string, number> | null }) {
  return GROUPS.map(({ kind, title, note }) => (
    <section key={kind} aria-labelledby={kind} className="space-y-4">
      <h2 id={kind} className="text-xl">
        {title}
      </h2>
      {note && <p className="text-sm text-muted">{note}</p>}
      <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
        {areasOf(kind)
          .toSorted((a, b) => a.name.localeCompare(b.name))
          .map(({ slug, name }) => (
            <li key={slug}>
              <SiteLink
                href={areaPath(slug)}
                className="group flex items-baseline justify-between gap-3 rounded-xl border border-rule bg-panel px-4 py-3 text-ink no-underline hover:border-accent"
              >
                <span className="group-hover:underline">{name}</span>{" "}
                {counts && <span className="text-sm text-muted">{placeCount(counts[slug] ?? 0)}</span>}
              </SiteLink>
            </li>
          ))}
      </ul>
    </section>
  ));
}
