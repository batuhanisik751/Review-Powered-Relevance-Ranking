"use client";

import { useLinkStatus } from "next/link";

/** Marks the link around it while its page loads (data-pending), for the link's own style. */
export function LinkPending() {
  const { pending } = useLinkStatus();
  return pending ? <span data-pending="" hidden /> : null;
}
