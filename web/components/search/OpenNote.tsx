"use client";

import { useRouter } from "next/navigation";
import { type ReactNode, useTransition } from "react";

import { clock, quarterOf } from "@/lib/hours";
import { useNow } from "@/lib/site/now";

type Props = {
  openAt?: number | null; // the quarter hour the list is for; none while there is no answer
  holiday?: boolean;
  /** Searches again in place, for a location search; otherwise the page is asked for again. */
  onAgain?: () => void;
};

/** What "Open now" leaves out, and, on a page left open or gone back to, what time its list is for
 *  (decision F.36). */
export function OpenNote({ onAgain, ...rest }: Props) {
  const now = useNow();
  return <OpenNoteLine {...rest} now={now} again={onAgain ? <Again onClick={onAgain} /> : <AskAgain />} />;
}

export function OpenNoteLine({ openAt, holiday, now, again }: Omit<Props, "onAgain"> & { now: Date | null; again: ReactNode }) {
  const past = now !== null && typeof openAt === "number" && quarterOf(now) !== openAt;
  return (
    <p className="text-xs text-muted">
      {past
        ? `This list is for ${clock(openAt)}, and places may have opened or closed since.`
        : "Only places listed as open right now."}{" "}
      Most places have no hours listed, so some open places are missing here.
      {holiday && " Today is a holiday, so hours may differ."}
      {past && <> {again}</>}
    </p>
  );
}

function Again({ onClick, busy }: { onClick: () => void; busy?: boolean }) {
  return (
    <button
      type="button"
      onClick={(e) => {
        if (busy) return;
        // The button goes away with the new list: the keyboard goes to the group, not nowhere.
        e.currentTarget.closest<HTMLElement>("[role=group]")?.focus();
        onClick();
      }}
      aria-disabled={busy}
      className="text-accent-text underline aria-disabled:cursor-wait aria-disabled:opacity-60"
    >
      Check again
    </button>
  );
}

function AskAgain() {
  const router = useRouter();
  const [busy, start] = useTransition();
  return <Again busy={busy} onClick={() => start(() => router.refresh())} />;
}
