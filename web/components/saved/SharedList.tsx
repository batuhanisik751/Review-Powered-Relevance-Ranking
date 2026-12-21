"use client";

import { useEffect, useState, useSyncExternalStore } from "react";

import { RatingSummaryLine } from "@/components/place/Stars";
import { SiteLink } from "@/components/site/SiteLink";

import type { ListedPlace } from "@/lib/api/places";
import { fetchPlaces } from "@/lib/site/client";
import { LIST_NAMES, placeCard, type SavedList, type SaveOutcome, savePlaces } from "@/lib/site/saved";
import { parseShared } from "@/lib/site/share-list";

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

type ViewProps = { state: SharedState; added: Added | null; onAddAll: () => void; onRetry: () => void };

export function SharedListView({ state, added, onAddAll, onRetry }: ViewProps) {
  if (state.kind === "loading") return <p className="js-only text-muted">Loading the list…</p>;
  if (state.kind === "none") {
    return (
      <p>
        This link has no places in it. It may have been cut short when it was sent.{" "}
        <SiteLink href="/">Find a place</SiteLink>
      </p>
    );
  }
  if (state.kind === "failed") {
    return (
      <div className="space-y-3">
        <p role="alert">{state.message}</p>
        <button
          type="button"
          onClick={onRetry}
          className="rounded border border-field px-3 py-1.5 text-sm hover:border-accent"
        >
          Try again
        </button>
      </div>
    );
  }
  const { list, places, missing } = state;
  if (places.length === 0) return <p>None of the places in this list are on bostonbites any more.</p>;
  return (
    <section aria-labelledby="shared-places" className="space-y-4">
      <h2 id="shared-places" className="text-xl">
        {count(places.length)} {list === "want" ? "to try" : "they've been to"}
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

function subscribeHash(onChange: () => void): () => void {
  window.addEventListener("hashchange", onChange);
  return () => window.removeEventListener("hashchange", onChange);
}

/** The list in this page's link (decision F.27). The browser reads it from after the # and asks for
 *  its places in a request body, so the list is never in a URL the server sees. */
export function SharedList() {
  const hash = useSyncExternalStore(
    subscribeHash,
    () => location.hash,
    () => null,
  );
  const [attempt, setAttempt] = useState(0);
  const [answer, setAnswer] = useState<{ to: string; state: SharedState } | null>(null);
  const [added, setAdded] = useState<(Added & { to: string }) | null>(null);
  const asked = `${attempt} ${hash}`;
  const shared = hash === null ? null : parseShared(hash);

  useEffect(() => {
    const wanted = hash === null ? null : parseShared(hash);
    if (!wanted) return;
    let current = true;
    void fetchPlaces(wanted.keys).then((r) => {
      if (!current) return;
      const state: SharedState = r.ok
        ? { kind: "ready", list: wanted.list, places: r.data.places, missing: r.data.missing.length }
        : { kind: "failed", message: r.message };
      setAnswer({ to: `${attempt} ${hash}`, state });
    });
    return () => {
      current = false;
    };
  }, [hash, attempt]);

  let state: SharedState = { kind: "loading" };
  if (hash !== null && !shared) state = { kind: "none" };
  else if (answer?.to === asked) state = answer.state;
  return (
    <SharedListView
      state={state}
      added={added?.to === asked ? added : null}
      onAddAll={() => {
        if (state.kind === "ready") setAdded({ ...savePlaces(state.places, "want"), to: asked });
      }}
      onRetry={() => setAttempt((n) => n + 1)}
    />
  );
}
