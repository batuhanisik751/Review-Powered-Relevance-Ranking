import { SiteLink } from "@/components/site/SiteLink";
import { ThemeToggle } from "@/components/site/ThemeToggle";

/** The harbor band (decision F.23): its links and button take the band's colors. On phones the
 *  links have a row of their own, under the site's name and the button. */
export function SiteHeader() {
  return (
    <header className="band border-b border-rule">
      <div className="mx-auto flex max-w-5xl flex-wrap items-center gap-x-5 gap-y-2 px-4 py-4 sm:px-6">
        <SiteLink href="/" className="mr-auto text-lg font-semibold tracking-tight text-ink no-underline">
          bostonbites
        </SiteLink>
        <nav aria-label="Site" className="order-last w-full sm:order-none sm:w-auto">
          <ul className="flex flex-wrap gap-x-5 gap-y-2 text-sm">
            <li>
              <SiteLink href="/neighborhoods" className="text-muted no-underline hover:text-ink hover:underline">
                Neighborhoods
              </SiteLink>
            </li>
            <li>
              <SiteLink href="/saved" className="text-muted no-underline hover:text-ink hover:underline">
                Saved
              </SiteLink>
            </li>
            <li>
              <SiteLink href="/how-it-works" className="text-muted no-underline hover:text-ink hover:underline">
                How it works
              </SiteLink>
            </li>
            <li>
              <SiteLink href="/about" className="text-muted no-underline hover:text-ink hover:underline">
                About
              </SiteLink>
            </li>
          </ul>
        </nav>
        <ThemeToggle />
      </div>
    </header>
  );
}
