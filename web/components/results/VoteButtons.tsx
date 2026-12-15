"use client";

import { useState } from "react";

import { sendVote } from "@/lib/site/client";
import { useHydrated } from "@/lib/site/hydrated";

type Vote = "up" | "down";
export type VoteState =
  | { kind: "idle" }
  | { kind: "sending"; vote: Vote }
  | { kind: "saved"; vote: Vote }
  | { kind: "failed"; message: string };

const MESSAGES: Partial<Record<string, string>> = {
  feedback_full: "Votes are paused for today.",
  feedback_off: "Votes are off right now.",
  network: "Couldn't reach bostonbites, so your vote wasn't saved.",
};
const FAILED = "Couldn't save your vote. Try again.";

/** Send one vote; the state to show after it. */
export async function castVote(v: { q: string; place: string; vote: Vote; token: string }): Promise<VoteState> {
  const r = await sendVote(v);
  return r.ok ? { kind: "saved", vote: v.vote } : { kind: "failed", message: MESSAGES[r.code] ?? FAILED };
}

function message(state: VoteState): string {
  if (state.kind === "saved") return "Vote saved";
  if (state.kind === "failed") return state.message;
  return "";
}

/**
 * The two buttons and what happened to the vote. One vote per result per page: once sent,
 * the buttons are aria-disabled (not disabled, so keyboard focus stays where it was). Each
 * button's name ends with the place's, hidden, since every result has the same two buttons.
 */
export function VoteView({ name, state, onVote }: { name: string; state: VoteState; onVote: (v: Vote) => void }) {
  const chosen = state.kind === "saved" || state.kind === "sending" ? state.vote : null;
  const locked = state.kind === "sending" || state.kind === "saved";
  const click = (v: Vote) => () => {
    if (!locked) onVote(v);
  };
  const button =
    "rounded border border-field px-2 py-0.5 hover:border-accent aria-pressed:border-accent aria-pressed:text-accent-text aria-disabled:cursor-default aria-disabled:hover:border-field";
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
      <button type="button" aria-pressed={chosen === "up"} aria-disabled={locked} onClick={click("up")} className={button}>
        Good match<span className="sr-only"> for {name}</span>
      </button>
      <button
        type="button"
        aria-pressed={chosen === "down"}
        aria-disabled={locked}
        onClick={click("down")}
        className={button}
      >
        Not a match<span className="sr-only"> for {name}</span>
      </button>
      <p aria-live="polite" className="min-h-4">
        {message(state)}
      </p>
    </div>
  );
}

/**
 * Votes on a result (decision 6.1). None when the search gave no token (votes are off),
 * and none until scripts run: a vote is sent with fetch.
 */
export function VoteButtons({ q, place, name, token }: { q: string; place: string; name: string; token: string | null }) {
  const [state, setState] = useState<VoteState>({ kind: "idle" });
  const hydrated = useHydrated();
  if (!token || !hydrated) return null;
  const vote = async (v: Vote) => {
    setState({ kind: "sending", vote: v });
    setState(await castVote({ q, place, vote: v, token }));
  };
  return <VoteView name={name} state={state} onVote={vote} />;
}
