import { Announce } from "@/components/site/Announcer";
import { RESTING } from "@/lib/site/copy";
import type { SearchState } from "@/lib/site/data";
import { onlyPlacesWith } from "@/lib/site/format";

function statusText(state: SearchState): string {
  switch (state.kind) {
    case "results":
      return [`Page ${state.page} of ${state.pages} for “${state.res.query}”`, onlyPlacesWith(state.res.filters)]
        .filter(Boolean)
        .join(", ");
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
 * What the page now shows. Visible for results; for the other states the panel below says
 * it, so here it is for screen readers only. It is read out through the layout's live
 * region (Announce), which is in the page before a search arrives: this line comes with a
 * fresh page, already filled in, and a live region here might not be read.
 */
export function StatusLine({ state }: { state: SearchState }) {
  const visible = state.kind === "results";
  const text = statusText(state);
  return (
    <>
      <p className={visible ? "text-sm text-muted" : "sr-only"}>{text}</p>
      <Announce text={text} />
    </>
  );
}
