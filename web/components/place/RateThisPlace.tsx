"use client";

import { useRouter } from "next/navigation";
import { useState, useSyncExternalStore } from "react";

import { sendRating } from "@/lib/site/client";
import { useHydrated } from "@/lib/site/hydrated";

import { StarShape } from "./Stars";

// Rating a place (decision F.25). Only the place and the stars are sent. This device keeps a note
// that it rated the place (localStorage, never sent), so the form shows the rating it gave rather
// than taking another; clearing the browser's storage lets it rate again, within the API's limits.

export type RateState =
  | { kind: "idle" }
  | { kind: "sending"; stars: number }
  | { kind: "saved"; stars: number }
  | { kind: "failed"; message: string };

export const PICK_FIRST = "Pick 1 to 5 stars first.";
const NETWORK = "Couldn't reach bostonbites, so your rating wasn't saved.";
const FAILED = "Couldn't save your rating. Try again.";
const REMEMBER = "bostonbites-rated:";

const starWord = (n: number) => `${n} ${n === 1 ? "star" : "stars"}`;

/** The stars this device gave the place, or null (none, unreadable, or no storage). */
export function rememberedStars(place: string): number | null {
  try {
    const n = Number(localStorage.getItem(REMEMBER + place));
    return Number.isInteger(n) && n >= 1 && n <= 5 ? n : null;
  } catch {
    return null;
  }
}

function remember(place: string, stars: number): void {
  try {
    localStorage.setItem(REMEMBER + place, String(stars));
  } catch {
    // private browsing or storage full: the rating is saved all the same
  }
}

/** Send the chosen stars; the state to show after. Nothing is sent without a choice. A full day
 *  shows the API's own message, which says which limit was reached. */
export async function submitRating(place: string, chosen: number | null): Promise<RateState> {
  if (chosen === null) return { kind: "failed", message: PICK_FIRST };
  const r = await sendRating({ place, stars: chosen });
  if (!r.ok) {
    if (r.code === "network") return { kind: "failed", message: NETWORK };
    return { kind: "failed", message: r.code === "ratings_full" ? r.message : FAILED };
  }
  remember(place, chosen);
  return { kind: "saved", stars: chosen };
}

type ViewProps = {
  name: string;
  chosen: number | null;
  state: RateState;
  remembered: number | null;
  hydrated: boolean;
  onChoose: (stars: number) => void;
  onSave: () => void;
};

/**
 * The form: five radio buttons, each a star with its number of stars in words, and Save. It is in
 * the server's HTML so it keeps its space while scripts load (invisible until they run), and gone
 * where scripts are off (`js-only`), since it saves with fetch.
 */
export function RateView({ name, chosen, state, remembered, hydrated, onChoose, onSave }: ViewProps) {
  const saved = state.kind === "saved";
  const locked = state.kind === "sending" || saved || remembered !== null;
  const shown = saved || remembered === null ? chosen : remembered;
  let message = "";
  if (state.kind === "sending") message = "Saving…";
  else if (saved) message = "Saved. Thank you.";
  else if (state.kind === "failed") message = state.message;
  else if (remembered !== null) message = `You rated this ${starWord(remembered)} on this device.`;
  return (
    <section aria-labelledby="rate-place" className={`js-only ${hydrated ? "" : "invisible "}space-y-3`}>
      <h2 id="rate-place" className="text-lg">
        Rate this place
      </h2>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (!locked) onSave();
        }}
      >
        <fieldset aria-labelledby="rate-place" className="flex flex-wrap gap-1">
          {[1, 2, 3, 4, 5].map((n) => (
            <label
              key={n}
              className="inline-flex cursor-pointer rounded p-1 text-star has-[input:focus-visible]:outline-2 has-[input:focus-visible]:outline-offset-2 has-[input:focus-visible]:outline-accent"
            >
              <input
                type="radio"
                name="stars"
                value={n}
                checked={shown === n}
                onChange={() => {
                  if (!locked) onChoose(n);
                }}
                className="sr-only"
              />
              <span aria-hidden="true" className="block size-7">
                <StarShape filled={shown !== null && n <= shown} />
              </span>
              <span className="sr-only">{starWord(n)}</span>
            </label>
          ))}
        </fieldset>
        <button
          type="submit"
          aria-disabled={locked}
          className="rounded border border-field px-3 py-1 text-sm hover:border-accent aria-disabled:cursor-default aria-disabled:hover:border-field"
        >
          Save rating
        </button>
        <p aria-live="polite" className="min-h-5 text-sm">
          {message}
        </p>
      </form>
      <p className="text-xs text-muted">
        Ratings of {name} come from bostonbites visitors and aren&apos;t verified. Only the place, the stars and the
        time are kept.
      </p>
    </section>
  );
}

const noSubscribe = () => () => {};

/** Rating a place, on its page. After a save the page is refreshed from the server, whose summary
 *  the rating has just expired, so its own summary line shows the new count. Going Back to a
 *  search list may still show that list as it was, until it is loaded again. */
export function RateThisPlace({ placeKey, name }: { placeKey: string; name: string }) {
  const router = useRouter();
  const hydrated = useHydrated();
  const remembered = useSyncExternalStore(
    noSubscribe,
    () => rememberedStars(placeKey),
    () => null,
  );
  const [chosen, setChosen] = useState<number | null>(null);
  const [state, setState] = useState<RateState>({ kind: "idle" });
  const save = async () => {
    if (chosen !== null) setState({ kind: "sending", stars: chosen });
    const next = await submitRating(placeKey, chosen);
    setState(next);
    if (next.kind === "saved") router.refresh();
  };
  return (
    <RateView
      name={name}
      chosen={chosen}
      state={state}
      remembered={state.kind === "saved" ? null : remembered}
      hydrated={hydrated}
      onChoose={(n) => {
        setChosen(n);
        if (state.kind === "failed") setState({ kind: "idle" });
      }}
      onSave={() => void save()}
    />
  );
}
