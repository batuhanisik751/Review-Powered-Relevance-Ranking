"use client";

import { type ReactNode, useReducer, useRef } from "react";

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
  locationReducer,
  locationStatus,
  searchAgain,
  searchNearMe,
} from "@/lib/site/location";

import { FilterBar } from "./FilterBar";

type Props = {
  q: string;
  city?: string;
  has: string[]; // the filters on in the page's address
  formId: string; // the search box's form, for FilterBar
  area: string | null; // the area the query named (parsed.area), for the status line
  children: ReactNode;
};

/**
 * "Use my location": searches again from the browser's position and shows those results
 * in place of `children` (the server's). The position stays in this component, for
 * "More results" and the filters, and is never stored. Without scripts there is no button.
 * The filters are here since they search from the position too, once it is in use.
 */
export function UseMyLocation({ q, city, has, formId, area, children }: Props) {
  const hydrated = useHydrated();
  const [state, dispatch] = useReducer(locationReducer, { kind: "idle" });
  const where = useRef<Coords | null>(null);
  const busy = state.kind === "locating" || state.kind === "searching";
  const done = state.kind === "done" ? state : null;
  const on = done ? (done.res.filters ?? []) : has;
  const nothing = done?.res.results.length === 0;

  const start = async () => {
    if (busy) return;
    where.current = await searchNearMe({ q, city, has: on }, dispatch);
  };
  const more = async () => {
    if (!canSearchAgain(state) || !where.current) return;
    dispatch({ type: "more" });
    await searchAgain({ q, city, has: on, offset: state.res.results.length }, where.current, dispatch);
  };
  const filter = async (next: string[]) => {
    if (!canSearchAgain(state) || !where.current) return;
    dispatch({ type: "filter" });
    await searchAgain({ q, city, has: next }, where.current, dispatch);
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
        formId={formId}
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
