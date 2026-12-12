import { SiteLink } from "@/components/site/SiteLink";

import { EXAMPLES } from "@/lib/site/examples";

/** Searches to start from, each a plain link to its results. */
export function Examples() {
  return (
    <section aria-labelledby="examples" className="space-y-3">
      <h2 id="examples" className="text-base text-muted">
        Or start from one of these
      </h2>
      <ul className="flex flex-wrap gap-2">
        {EXAMPLES.map((q) => (
          <li key={q}>
            <SiteLink
              href={`/search?${new URLSearchParams({ q })}`}
              className="inline-block rounded-full border border-field px-3 py-1 text-sm text-ink no-underline hover:border-accent hover:text-accent-text"
            >
              {q}
            </SiteLink>
          </li>
        ))}
      </ul>
    </section>
  );
}
