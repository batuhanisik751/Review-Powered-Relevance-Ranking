"use client";

import { hoursLabel, type Week } from "@/lib/hours";
import { useNow } from "@/lib/site/now";

/** "Open until 10 PM" or "Closed, opens 8 AM", worked out in the browser, since the page may have been
 *  made hours ago (decision F.35). Nothing for a place whose hours aren't known. */
export function OpenLabel({ hours }: { hours: Week | null | undefined }) {
  const now = useNow();
  return hours ? <OpenLine hours={hours} now={now} /> : null;
}

/** The line at a given time; before there is one, its room, so that nothing moves when it comes. */
export function OpenLine({ hours, now }: { hours: Week; now: Date | null }) {
  const label = now && hoursLabel(hours, now);
  return (
    <p className={`text-sm font-medium ${label?.open ? "text-match" : "text-muted"}`}>
      {label ? (
        <>
          <span
            aria-hidden="true"
            className={`mr-1.5 inline-block size-2 rounded-full border border-current ${label.open ? "bg-current" : ""}`}
          />
          {label.text}
        </>
      ) : (
        <>
          {"\u00a0"}
          <span className="hidden noscript:inline">Hours are on this place&apos;s page.</span>
        </>
      )}
    </p>
  );
}
