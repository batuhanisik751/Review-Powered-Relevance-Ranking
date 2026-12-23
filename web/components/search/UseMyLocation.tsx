"use client";

import { type ReactNode, useReducer, useRef, useState } from "react";

import { HintLines } from "@/components/results/HintLines";
import { ResultCard } from "@/components/results/ResultCard";
import { ResultsWithMap } from "@/components/results/ResultsWithMap";
import { SearchStates } from "@/components/results/SearchStates";
import { askedAttributes } from "@/lib/search/features";
import { MAX_WINDOW } from "@/lib/search/limits";
import { LOCATION_PRIVACY } from "@/lib/site/copy";
import { useHydrated } from "@/lib/site/hydrated";
import {
  canSearchAgain,
  type Coords,
  type LocationEvent,
  locationReducer,
  locationStatus,
  searchAgain,
  searchNearMe,
} from "@/lib/site/location";
import type { FiltersOn } from "@/lib/site/search-path";

import { FilterBar } from "./FilterBar";

type Props = {
  q: string;
  city?: string;
  filters: FiltersOn; // those on in the page's address
  openAt: number | null; // the time the page's results are open at, with that filter on
  holiday: boolean; // today is one, for the filters' words
  address: string; // the page's own, which is also the search box's form's id
  area: string | null; // the area the query named (parsed.area), for the status line
  children: ReactNode;
};

/**
 * "Use my location": searches again from the browser's position and shows those results
 * in place of `children` (the server's). The position stays in this component, for
 * "More results" and the filters, and is never stored. Without scripts there is no button.
 * The filters are here since they search from the position too, once it is in use.
 */
export function UseMyLocation({ q, city, filters, openAt, holiday, address, area, children }: Props) {
  const hydrated = useHydrated();
  const [state, dispatch] = useReducer(locationReducer, { kind: "idle" });
  const where = useRef<Coords | null>(null);
  // Next keeps this component, and its state, from one search to the next: a new address starts over.
  const [shown, setShown] = useState(address);
  if (shown !== address) {
    setShown(address);
    dispatch({ type: "reset" });
  }
  // Only the last request's answer counts: a late one must not pass for the one after it.
  const last = useRef(0);
  const request = () => {
    const n = ++last.current;
    const current = () => n === last.current;
    return { current, send: (e: LocationEvent) => current() && dispatch(e) };
  };
  const busy = state.kind === "locating" || state.kind === "searching";
  const done = state.kind === "done" ? state : null;
  const on = done ? { has: done.res.filters ?? [], open: typeof done.res.openAt === "number" } : filters;
  const nothing = done?.res.results.length === 0;

  const start = async () => {
    if (busy) return;
    const { current, send } = request();
    const at = await searchNearMe({ q, city, ...on }, send);
    if (current()) where.current = at;
  };
  const more = async () => {
    if (!canSearchAgain(state) || !where.current) return;
    const { send } = request();
    send({ type: "more" });
    await searchAgain({ q, city, ...on, offset: state.res.results.length }, where.current, send);
  };
  const filter = async (next: FiltersOn) => {
    if (!canSearchAgain(state) || !where.current) return;
    const { send } = request();
    send({ type: "filter" });
    await searchAgain({ q, city, ...next }, where.current, send);
  };

  return (
    <>
      {/* In the server's page too, so the results don't move when scripts load: invisible
          until then (the button needs them), and gone where scripts are off (`js-only`). */}
      <div className={hydrated ? "js-only space-y-1" : "js-only invisible space-y-1"}>
        <button
          type="button"
          onClick={start}
          aria-disabled={busy}
          className="rounded border border-field px-3 py-1.5 text-sm hover:border-accent aria-disabled:cursor-wait"
        >
          Use my location
        </button>
        <p className="text-xs text-muted">{LOCATION_PRIVACY}</p>
        {/* With nothing found the panel below says it, so here it is for screen readers only. */}
        <p role="status" aria-live="polite" className={nothing && !done?.filterError ? "sr-only" : "text-sm"}>
          {locationStatus(state, area)}
        </p>
      </div>
      <FilterBar
        q={q}
        city={city}
        on={on}
        formId={address}
        openAt={done ? done.res.openAt : openAt}
        holiday={holiday}
        onChange={done ? filter : undefined}
        busy={done ? !canSearchAgain(done) : undefined}
      />
      {done && nothing ? (
        <>
          <HintLines res={done.res} />
          <SearchStates state={{ kind: "notice", res: done.res }} />
        </>
      ) : done ? (
        <div className="space-y-6">
          <HintLines res={done.res} />
          <ResultsWithMap results={done.res.results} first={1}>
            <ol className="space-y-3">
              {done.res.results.map((r, i) => (
                <li key={r.key} id={`result-${i + 1}`}>
                  <ResultCard
                    result={r}
                    rank={i + 1}
                    asked={askedAttributes(done.res)}
                    q={done.res.query}
                    scoring={done.res.scoring}
                    rating={r.visitorRating ?? null}
                  />
                </li>
              ))}
            </ol>
            {done.res.results.length < Math.min(done.res.total, MAX_WINDOW) && (
              <button
                type="button"
                onClick={more}
                aria-disabled={!canSearchAgain(done)}
                className="rounded border border-field px-3 py-1.5 text-sm hover:border-accent"
              >
                More results
              </button>
            )}
            {done.moreError && <p role="alert">{done.moreError}</p>}
          </ResultsWithMap>
        </div>
      ) : (
        children
      )}
    </>
  );
}
