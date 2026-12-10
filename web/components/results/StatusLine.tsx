import type { SearchState } from "@/lib/site/data";

const RESTING = "Search is resting. Try again in a moment.";

function statusText(state: SearchState): string {
  switch (state.kind) {
    case "results":
      return `Page ${state.page} of ${state.pages} for “${state.res.query}”`;
    case "notice":
      return state.res.notice?.message ?? "";
    case "resting":
      return RESTING;
    case "invalid":
      return state.message;
    case "blank":
      return "";
  }
}

/**
 * What the page now shows, for screen readers when it changes. Visible for results; for
 * the other states the panel below says it, so here it is read only.
 */
export function StatusLine({ state }: { state: SearchState }) {
  const visible = state.kind === "results";
  return (
    <p role="status" aria-live="polite" className={visible ? "text-sm text-muted" : "sr-only"}>
      {statusText(state)}
    </p>
  );
}
