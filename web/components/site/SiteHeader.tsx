import Link from "next/link";

export function SiteHeader() {
  return (
    <header className="border-b border-rule">
      <div className="mx-auto flex max-w-5xl flex-wrap items-baseline justify-between gap-x-6 gap-y-2 px-4 py-4 sm:px-6">
        <Link href="/" className="font-mono text-lg text-accent no-underline">
          bostonbites
        </Link>
        <nav aria-label="Site">
          <ul className="flex gap-5 text-sm">
            <li>
              <Link href="/how-it-works" className="text-muted no-underline hover:text-ink hover:underline">
                How it works
              </Link>
            </li>
            <li>
              <Link href="/about" className="text-muted no-underline hover:text-ink hover:underline">
                About
              </Link>
            </li>
          </ul>
        </nav>
      </div>
    </header>
  );
}
