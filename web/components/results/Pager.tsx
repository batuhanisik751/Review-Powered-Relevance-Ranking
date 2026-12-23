import { SiteLink } from "@/components/site/SiteLink";
import { type FiltersOn, searchPath } from "@/lib/site/search-path";

type Props = { q: string; city?: string; page: number; pages: number } & Partial<FiltersOn>;

/** The search results' pages. */
export function Pager({ q, city, has, open, page, pages }: Props) {
  return <PageLinks page={page} pages={pages} pageHref={(n) => searchPath({ q, city, has, open, page: n })} />;
}

/** Plain links to each page, so paging works without JavaScript. */
export function PageLinks({ page, pages, pageHref }: { page: number; pages: number; pageHref: (n: number) => string }) {
  if (pages <= 1) return null;
  const link = "rounded px-2 py-1 hover:bg-panel";
  return (
    <nav aria-label="Pages" className="mt-8 border-t border-rule pt-4">
      <ul className="flex flex-wrap items-center gap-2 text-sm">
        {page > 1 && (
          <li>
            <SiteLink href={pageHref(page - 1)} rel="prev" className={link}>
              Previous page
            </SiteLink>
          </li>
        )}
        {Array.from({ length: pages }, (_, i) => i + 1).map((n) => (
          <li key={n}>
            {n === page ? (
              <span aria-current="page" className="rounded bg-accent px-2 py-1 font-medium text-page">
                {n}
              </span>
            ) : (
              <SiteLink href={pageHref(n)} aria-label={`Page ${n}`} className={link}>
                {n}
              </SiteLink>
            )}
          </li>
        ))}
        {page < pages && (
          <li>
            <SiteLink href={pageHref(page + 1)} rel="next" className={link}>
              Next page
            </SiteLink>
          </li>
        )}
      </ul>
    </nav>
  );
}
