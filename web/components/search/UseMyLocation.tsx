"use client";

import { type ReactNode, useReducer, useRef, useSyncExternalStore } from "react";

import { HintLines } from "@/components/results/HintLines";
import { ResultCard } from "@/components/results/ResultCard";
import { ResultsWithMap } from "@/components/results/ResultsWithMap";
import { MAX_WINDOW } from "@/lib/search/limits";
import { LOCATION_PRIVACY } from "@/lib/site/copy";
import { type Coords, locationReducer, locationStatus, searchMore, searchNearMe } from "@/lib/site/location";

const noSubscribe = () => () => {};

/** False in the server's HTML and while hydrating, then true: the button needs scripts. */
function useHydrated(): boolean {
  return useSyncExternalStore(
    noSubscribe,
    () => true,
    () => false,
  );
}

type Props = {
  q: string;
  city?: string;
  area: string | null; // the area the query named (parsed.area), for the status line
  children: ReactNode;
};

/**
 * "Use my location": searches again from the browser's position and shows those results
 * in place of `children` (the server's). The position stays in this component, for
 * "More results", and is never stored. Without scripts there is no button.
 */
export function UseMyLocation({ q, city, area, children }: Props) {
  const hydrated = useHydrated();
  const [state, dispatch] = useReducer(locationReducer, { kind: "idle" });
  const where = useRef<Coords | null>(null);
  const busy = state.kind === "locating" || state.kind === "searching";

  const start = async () => {
    if (busy) return;
    where.current = await searchNearMe({ q, city }, dispatch);
  };
  const more = async () => {
    if (state.kind !== "done" || state.loadingMore || !where.current) return;
    dispatch({ type: "more" });
    await searchMore({ q, city, offset: state.res.results.length }, where.current, dispatch);
  };

  return (
    <>
      {hydrated && (
        <div className="space-y-1">
          <button
            type="button"
            onClick={start}
            aria-disabled={busy}
            className="rounded border border-field px-3 py-1.5 text-sm hover:border-accent aria-disabled:cursor-wait"
          >
            Use my location
          </button>
          <p className="text-xs text-muted">{LOCATION_PRIVACY}</p>
          <p role="status" aria-live="polite" className="text-sm">
            {locationStatus(state, area)}
          </p>
        </div>
      )}
      {state.kind === "done" ? (
        <div className="space-y-6">
          <HintLines res={state.res} />
          <ResultsWithMap results={state.res.results} first={1}>
            <ol className="divide-y divide-rule">
              {state.res.results.map((r, i) => (
                <li key={r.key} id={`result-${i + 1}`} className="py-6 first:pt-0">
                  <ResultCard result={r} rank={i + 1} asked={state.res.parsed.attributes} q={state.res.query} />
                </li>
              ))}
            </ol>
            {state.res.results.length < Math.min(state.res.total, MAX_WINDOW) && (
              <button
                type="button"
                onClick={more}
                aria-disabled={state.loadingMore}
                className="rounded border border-field px-3 py-1.5 text-sm hover:border-accent"
              >
                More results
              </button>
            )}
            {state.moreError && <p role="alert">{state.moreError}</p>}
          </ResultsWithMap>
        </div>
      ) : (
        children
      )}
    </>
  );
}
