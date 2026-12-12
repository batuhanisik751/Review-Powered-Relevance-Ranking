import { SiteLink } from "@/components/site/SiteLink";

export function SiteHeader() {
  return (
    <header className="border-b border-rule">
      <div className="mx-auto flex max-w-5xl flex-wrap items-baseline justify-between gap-x-6 gap-y-2 px-4 py-4 sm:px-6">
        <SiteLink href="/" className="font-mono text-lg text-accent no-underline">
          bostonbites
        </SiteLink>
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
      </div>
    </header>
  );
}
