"use client";

import { type ReactNode, useEffect, useReducer, useRef, useState } from "react";

import { HintLines } from "@/components/results/HintLines";
import { NearStation } from "@/components/results/NearStation";
import { ResultCard } from "@/components/results/ResultCard";
import { ResultsWithMap } from "@/components/results/ResultsWithMap";
import { SearchStates } from "@/components/results/SearchStates";
import { askedAttributes } from "@/lib/search/features";
import { MAX_WINDOW } from "@/lib/search/limits";
import type { Prefer } from "@/lib/search/types";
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

import { CloserSlider, STOPS } from "./CloserSlider";
import { FilterBar } from "./FilterBar";

/** How long the slider rests before it searches, so a drag past a stop isn't a search of its own. */
const SETTLE_MS = 400;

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
 * The filters are here since they search from the position too, once it is in use, and so is the
 * slider for how much being close matters (decision F.39), which asks for the position itself.
 */
export function UseMyLocation({ q, city, filters, openAt, holiday, address, area, children }: Props) {
  const hydrated = useHydrated();
  const [state, dispatch] = useReducer(locationReducer, { kind: "idle" });
  const where = useRef<Coords | null>(null);
  // Next keeps this component, and its state, from one search to the next: a new address starts over.
  const [shown, setShown] = useState(address);
  // The slider's stop, and the one the last search was sent with: each move is searched once at most,
  // whatever comes back.
  const [closer, setCloser] = useState({ stop: 0, sent: 0 });
  if (shown !== address) {
    setShown(address);
    setCloser({ stop: 0, sent: 0 });
    dispatch({ type: "reset" });
  }
  const { stop, sent } = closer;
  // Only the last request's answer counts: a late one must not pass for the one after it.
  const last = useRef(0);
  const request = () => {
    const n = ++last.current;
    const current = () => n === last.current;
    return { current, send: (e: LocationEvent) => current() && dispatch(e) };
  };
  // A new address, or leaving the page, gives up on whatever was asked for.
  useEffect(() => () => void last.current++, [address]);
  const busy = state.kind === "locating" || state.kind === "searching";
  const done = state.kind === "done" ? state : null;
  const on = done ? { has: done.res.filters ?? [], open: typeof done.res.openAt === "number" } : filters;
  const nothing = done?.res.results.length === 0;

  /** Runs a search with the slider where it is. One that fails puts it at `back`, the stop of the
   *  results then shown, unless another search has taken over. */
  const withStop = async (back: number, search: (r: ReturnType<typeof request>, prefer?: Prefer) => Promise<boolean>) => {
    const r = request();
    setCloser((c) => ({ ...c, sent: stop }));
    if (!(await search(r, STOPS[stop].prefer)) && r.current()) setCloser({ stop: back, sent: back });
  };
  const start = () => {
    if (busy) return;
    return withStop(0, async ({ current, send }, prefer) => {
      const deps = { geolocation: navigator.geolocation, wanted: current };
      const at = await searchNearMe({ q, city, ...on, prefer }, send, deps);
      if (current()) where.current = at;
      return at !== null;
    });
  };
  const more = async () => {
    if (!canSearchAgain(state) || !where.current) return;
    const { send } = request();
    send({ type: "more" });
    const prefer = STOPS[sent].prefer;
    await searchAgain({ q, city, ...on, prefer, offset: state.res.results.length }, where.current, send);
  };
  const filter = (next: FiltersOn) => {
    const at = where.current;
    if (!canSearchAgain(state) || !at) return;
    return withStop(sent, ({ send }, prefer) => {
      send({ type: "filter" });
      return searchAgain({ q, city, ...next, prefer }, at, send);
    });
  };
  // A move waits for whatever is under way, then searches from the position, or asks for it.
  const outside = done?.res.hints.includes("location_outside_city") ?? false;
  const waiting = busy || (done !== null && !canSearchAgain(done));
  useEffect(() => {
    if (stop === sent || waiting) return;
    const timer = setTimeout(() => void (done ? filter(on) : start()), SETTLE_MS);
    return () => clearTimeout(timer);
  });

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
      {/* With an area named, distance is from there, not from the visitor (decision 3.10). */}
      {area === null && (
        <div className={hydrated ? "js-only" : "js-only invisible"}>
          <CloserSlider stop={stop} onChange={(n) => setCloser((c) => ({ ...c, stop: n }))} outside={outside} />
        </div>
      )}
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
          <NearStation station={done.res.parsed.station} />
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
                    from={done.res.parsed.station?.name}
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
