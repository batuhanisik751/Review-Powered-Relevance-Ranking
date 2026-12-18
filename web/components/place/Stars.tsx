import { TABLER } from "@/components/icons/TablerIcon";

import type { RatingSummary } from "@/lib/api/ratings";
import { MIN_SHOWN, ratingView } from "@/lib/site/rating";

// A place's visitor rating (decision F.25): the words say it all, and the stars beside them are
// a picture only, so screen readers skip them.

/** One star, filled or outlined, in the current text color, at the size of its box. */
export function StarShape({ filled }: { filled: boolean }) {
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      viewBox="0 0 24 24"
      className="block size-full"
      fill={filled ? "currentColor" : "none"}
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={TABLER.star[0]} />
    </svg>
  );
}

/** Five stars filled to `value` (0 to 5, in halves). */
export function Stars({ value, large = false }: { value: number; large?: boolean }) {
  const size = large ? "size-5" : "size-4";
  return (
    <span aria-hidden="true" className="inline-flex shrink-0 text-star">
      {[1, 2, 3, 4, 5].map((i) => {
        const fill = value >= i ? "full" : value >= i - 0.5 ? "half" : "empty";
        return (
          <span key={i} data-star={fill} className={`relative ${size}`}>
            <StarShape filled={fill === "full"} />
            {fill === "half" && (
              <span className="absolute inset-y-0 left-0 w-1/2 overflow-hidden">
                <span className={`block ${size}`}>
                  <StarShape filled />
                </span>
              </span>
            )}
          </span>
        );
      })}
    </span>
  );
}

/** The summary in words: the average from MIN_SHOWN ratings, how many so far below that, or none
 *  yet. Nothing when the ratings couldn't be read, rather than a wrong line. */
export function RatingSummaryLine({ summary, large = false }: { summary: RatingSummary | null; large?: boolean }) {
  if (!summary) return null;
  const v = ratingView(summary);
  if (v.kind === "none") return <p className="text-sm text-muted">No ratings yet.</p>;
  if (v.kind === "few") {
    return (
      <p className="text-sm text-muted">
        {v.count} {v.count === 1 ? "rating" : "ratings"} so far; the average shows from {MIN_SHOWN}.
      </p>
    );
  }
  return (
    <p className={`flex flex-wrap items-center gap-x-2 ${large ? "" : "text-sm"}`}>
      <Stars value={v.stars} large={large} />
      <span>
        <span className="font-semibold text-ink tabular-nums">{v.average}</span> out of 5 from {v.count} ratings by
        bostonbites visitors
      </span>
    </p>
  );
}
