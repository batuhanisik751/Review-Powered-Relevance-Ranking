import { SiteLink } from "@/components/site/SiteLink";

import { Examples } from "@/components/search/Examples";
import { SearchForm } from "@/components/search/SearchForm";
import { SITE_CITIES } from "@/lib/site/cities";

// Served whole from the build or the cache, never by running a function per visit (docs/PLAN.md
// 9.0): the build fails if anything here reads uncached data.
export const ensureStatic = "navigation";

export default function Home() {
  return (
    <div className="space-y-12 pt-4 sm:pt-12">
      <section className="max-w-3xl space-y-6">
        <h1 className="text-3xl leading-tight sm:text-4xl">
          Find food and drink in Boston, and see why each place matched
        </h1>
        <SearchForm cities={SITE_CITIES} />
      </section>
      <Examples />
      <p className="text-sm text-muted">
        Each result shows the words in its listing that matched your search.{" "}
        <SiteLink href="/how-it-works">How search works</SiteLink>
      </p>
    </div>
  );
}
