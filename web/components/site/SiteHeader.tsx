import { SiteLink } from "@/components/site/SiteLink";
import { ThemeToggle } from "@/components/site/ThemeToggle";

export function SiteHeader() {
  return (
    <header className="border-b border-rule">
      <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-x-6 gap-y-2 px-4 py-4 sm:px-6">
        <SiteLink href="/" className="text-lg font-semibold tracking-tight text-accent-text no-underline">
          bostonbites
        </SiteLink>
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
          <nav aria-label="Site">
            <ul className="flex gap-5 text-sm">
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
      </div>
    </header>
  );
}
