import { footerDates } from "@/lib/site/cached";

import { SiteFooter } from "./SiteFooter";

/** The footer with the live index's data dates, cached with the page (lib/site/cached.ts). */
export async function LiveFooter() {
  return <SiteFooter dates={await footerDates()} />;
}
