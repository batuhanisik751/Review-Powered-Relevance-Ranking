"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";

import { OpenLabel } from "@/components/place/OpenLabel";
import { RatingSummaryLine } from "@/components/place/Stars";
import { Announce } from "@/components/site/Announcer";
import { SiteLink } from "@/components/site/SiteLink";

import type { ListedPlace } from "@/lib/api/places";
import { fetchPlaces } from "@/lib/site/client";
import { LIST_NAMES, placeCard, type SavedList, type SaveOutcome, savePlaces } from "@/lib/site/saved";
import { isListHash, parseShared } from "@/lib/site/share-list";

import { PlaceRow } from "./PlaceRow";
import { PROBLEMS, SaveButtons } from "./SaveButtons";

export type SharedState =
  | { kind: "loading" }
  | { kind: "none" }
  | { kind: "failed"; message: string }
  | { kind: "ready"; list: SavedList; places: ListedPlace[]; missing: number };

type Added = { outcome: SaveOutcome; added: number };

const count = (n: number) => `${n} ${n === 1 ? "place" : "places"}`;

function addedWords({ outcome, added }: Added): string {
  const words = added > 0 ? `Added ${count(added)}.` : "";
  if (outcome !== "saved") return `${words} ${PROBLEMS[outcome]}`.trim();
  return words || "They're all in your lists already.";
}

const NO_LIST = "This link has no places in it. It may have been cut short when it was sent.";
const NONE_LEFT = "None of the places in this list are on bostonbites any more.";
const HEADING = "shared-places";

/** What a screen reader hears when the list arrives or doesn't: nothing while waiting. */
export function spoken(state: SharedState): string {
  switch (state.kind) {
    case "loading":
      return "";
    case "none":
      return NO_LIST;
    case "failed":
      return state.message;
    case "ready":
      if (state.places.length === 0) return NONE_LEFT;
      return `${count(state.places.length)} ${state.list === "want" ? "to try" : "they've been to"}`;
  }
}

type ViewProps = {
  state: SharedState;
  added: Added | null;
  retrying: boolean; // asking again after a failure, whose message and button stay meanwhile
  onAddAll: () => void;
  onRetry: () => void;
};

export function SharedListView({ state, added, retrying, onAddAll, onRetry }: ViewProps) {
  if (state.kind === "loading") return <p className="js-only text-muted">Loading the list…</p>;
  if (state.kind === "none") {
    return (
      <p>
        {NO_LIST} <SiteLink href="/">Find a place</SiteLink>
      </p>
    );
  }
  if (state.kind === "failed") {
    return (
      <div className="space-y-3">
        <p>{state.message}</p>
        <button
          type="button"
          aria-disabled={retrying}
          onClick={() => {
            if (!retrying) onRetry();
          }}
          className="rounded border border-field px-3 py-1.5 text-sm hover:border-accent aria-disabled:cursor-wait"
        >
          {retrying ? "Trying again…" : "Try again"}
        </button>
      </div>
    );
  }
  const { places, missing } = state;
  if (places.length === 0) {
    return (
      <p id={HEADING} tabIndex={-1}>
        {NONE_LEFT}
      </p>
    );
  }
  return (
    <section aria-labelledby={HEADING} className="space-y-4">
      {/* Takes focus when a retry brings the list, since the button that asked is gone. */}
      <h2 id={HEADING} tabIndex={-1} className="text-xl">
        {spoken(state)}
      </h2>
      <div className="space-y-2 text-sm">
        <button type="button" onClick={onAddAll} className="rounded border border-field px-3 py-1 hover:border-accent">
          Add all to {LIST_NAMES.want}
        </button>
        <p role="status" className={added ? "" : "sr-only"}>
          {added && addedWords(added)}
        </p>
      </div>
      <ul className="space-y-3">
        {places.map((p) => (
          <li key={p.key}>
            <PlaceRow place={p} buttons={<SaveButtons place={placeCard(p)} />}>
              <OpenLabel hours={p.hours} />
              <RatingSummaryLine summary={p.visitorRating} />
            </PlaceRow>
          </li>
        ))}
      </ul>
      {missing > 0 && (
        <p className="text-sm text-muted">
          {missing === 1 ? "1 more place in this list isn't" : `${missing} more places in this list aren't`} on bostonbites
          any more.
        </p>
      )}
    </section>
  );
}

// The list this page showed last. The skip link points at #main, which would replace the list in
// the address, so a # part that isn't a list leaves the page's list as it was.
let kept: string | null = null;

function listHash(): string {
  const { hash } = location;
  if (isListHash(hash)) kept = hash;
  return isListHash(hash) ? hash : (kept ?? hash);
}

function subscribeHash(onChange: () => void): () => void {
  const changed = () => {
    if (kept !== null && !isListHash(location.hash)) history.replaceState(history.state, "", kept);
    onChange();
  };
  window.addEventListener("hashchange", changed);
  return () => window.removeEventListener("hashchange", changed);
}

/** The list in this page's link (decision F.27). The browser reads it from after the # and asks for
 *  its places in a request body, so the list is never in a URL the server sees. */
export function SharedList() {
  const hash = useSyncExternalStore(subscribeHash, listHash, () => null);
  const [attempt, setAttempt] = useState(0);
  const [answer, setAnswer] = useState<{ hash: string; attempt: number; state: SharedState } | null>(null);
  const [added, setAdded] = useState<(Added & { hash: string }) | null>(null);
  const readyFor = useRef<string | null>(null);
  const focusResult = useRef(false);

  useEffect(() => {
    // Next runs this again when the visitor comes back to the page: a list already here stays.
    const wanted = hash === null || hash === readyFor.current ? null : parseShared(hash);
    if (hash === null || !wanted) return;
    let current = true;
    void fetchPlaces(wanted.keys).then((r) => {
      if (!current) return;
      if (r.ok) readyFor.current = hash;
      const state: SharedState = r.ok
        ? { kind: "ready", list: wanted.list, places: r.data.places, missing: r.data.missing.length }
        : { kind: "failed", message: r.message };
      setAnswer({ hash, attempt, state });
    });
    return () => {
      current = false;
    };
  }, [hash, attempt]);

  let state: SharedState = { kind: "loading" };
  if (hash !== null && !parseShared(hash)) state = { kind: "none" };
  else if (answer?.hash === hash) state = answer.state;
  const retrying = state.kind === "failed" && answer?.attempt !== attempt;

  useEffect(() => {
    if (state.kind !== "ready" || !focusResult.current) return;
    focusResult.current = false;
    document.getElementById(HEADING)?.focus();
  }, [state.kind]);

  return (
    <>
      <Announce text={retrying ? "" : spoken(state)} />
      <SharedListView
        state={state}
        added={added?.hash === hash ? added : null}
        retrying={retrying}
        onAddAll={() => {
          if (state.kind === "ready" && hash !== null) setAdded({ ...savePlaces(state.places, "want"), hash });
        }}
        onRetry={() => {
          focusResult.current = true;
          setAttempt((n) => n + 1);
        }}
      />
    </>
  );
}
