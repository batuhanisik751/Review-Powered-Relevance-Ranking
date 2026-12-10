import type { ReactNode } from "react";

import { SiteFooter } from "./SiteFooter";
import { SiteHeader } from "./SiteHeader";

/** The page frame: skip link, header, the one main landmark, footer (`footer` replaces the
 * plain one, as the layout's streamed footer with live data dates does). */
export function SiteShell({
  children,
  dates = null,
  footer,
}: {
  children: ReactNode;
  dates?: Record<string, string> | null;
  footer?: ReactNode;
}) {
  return (
    <>
      <a href="#main" className="skip-link">
        Skip to results and content
      </a>
      <SiteHeader />
      <main id="main" tabIndex={-1} className="mx-auto w-full max-w-5xl flex-1 px-4 py-8 sm:px-6">
        {children}
      </main>
      {footer ?? <SiteFooter dates={dates} />}
    </>
  );
}
