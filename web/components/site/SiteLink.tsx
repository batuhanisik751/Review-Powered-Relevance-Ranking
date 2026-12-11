import Link from "next/link";
import type { ComponentProps } from "react";

/** A link that never prefetches, on view or on hover: each prefetch is a request the
 * firewall's per-address limit counts, and a prefetched results page would run a search
 * nobody asked for (docs/PLAN.md 9.0). ESLint allows next/link only here. */
export function SiteLink(props: Omit<ComponentProps<typeof Link>, "prefetch">) {
  return <Link {...props} prefetch={false} />;
}
