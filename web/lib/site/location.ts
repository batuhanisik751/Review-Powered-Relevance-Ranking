// Searching from the visitor's location (decision 6.3). The browser asks for permission;
// the position goes in one POST body and is kept only in the component that asked, for
// "More results" and the filters. Nothing is written to storage or cookies.

import type { ErrorCode } from "@/lib/api/errors";
import type { Prefer } from "@/lib/search/types";

import { searchWithLocation } from "./client";
import { LOCATION_OFF, LOCATION_OFF_AREA, RESTING } from "./copy";
import type { SiteSearch } from "./data";
import { onlyPlaces } from "./format";
import type { FiltersOn } from "./search-path";

const CLOSE_WORDS: Record<Prefer, string> = {
  balanced: ", nearby places count more",
  closest: ", nearby places first",
};

/** How long to wait for a position, the browser's permission prompt included. */
export const LOCATION_TIMEOUT_MS = 10_000;

export type Coords = { lat: number; lon: number };

export type LocationState =
  | { kind: "idle" }
  | { kind: "locating" }
  | { kind: "searching" }
  | {
      kind: "done";
      res: SiteSearch;
      loadingMore?: boolean;
      moreError?: string;
      filtering?: boolean; // searching again with other filters; res is still the last answer
      filterError?: string;
    }
  | { kind: "denied" }
  | { kind: "unavailable" }
  | { kind: "failed"; message: string };

export type LocationEvent =
  | { type: "reset" }
  | { type: "start" }
  | { type: "position" }
  | { type: "denied" }
  | { type: "timeout" }
  | { type: "unavailable" }
  | { type: "more" }
  | { type: "filter" }
  | { type: "result"; res: SiteSearch }
  | { type: "error"; code: ErrorCode | "network"; message: string };

function errorMessage(code: ErrorCode | "network", message: string): string {
  return code === "db_unavailable" || code === "index_not_ready" ? RESTING : message;
}

/** There are results, and nothing is loading: the next page or other filters can be asked for. */
export function canSearchAgain(state: LocationState): state is LocationState & { kind: "done" } {
  return state.kind === "done" && !state.loadingMore && !state.filtering;
}

export function locationReducer(state: LocationState, event: LocationEvent): LocationState {
  switch (event.type) {
    case "reset":
      return { kind: "idle" };
    case "start":
      return state.kind === "locating" || state.kind === "searching" ? state : { kind: "locating" };
    case "position":
      return state.kind === "locating" ? { kind: "searching" } : state;
    case "denied":
      return state.kind === "locating" ? { kind: "denied" } : state;
    case "timeout":
    case "unavailable":
      return state.kind === "locating" ? { kind: "unavailable" } : state;
    case "more":
      return canSearchAgain(state) ? { kind: "done", res: state.res, loadingMore: true } : state;
    case "filter":
      return canSearchAgain(state) ? { kind: "done", res: state.res, filtering: true } : state;
    case "result": {
      if (state.kind === "searching" || (state.kind === "done" && state.filtering)) {
        return { kind: "done", res: event.res };
      }
      if (state.kind !== "done" || !state.loadingMore) return state;
      const seen = new Set(state.res.results.map((r) => r.key));
      const results = [...state.res.results, ...event.res.results.filter((r) => !seen.has(r.key))];
      // The list is still one for the time it was first asked for (decision F.36).
      return { kind: "done", res: { ...event.res, results, openAt: state.res.openAt } };
    }
    case "error": {
      const message = errorMessage(event.code, event.message);
      if (state.kind === "searching") return { kind: "failed", message };
      if (state.kind === "done" && state.loadingMore) {
        return { kind: "done", res: state.res, loadingMore: false, moreError: message };
      }
      if (state.kind === "done" && state.filtering) return { kind: "done", res: state.res, filterError: message };
      return state;
    }
  }
}

/** The status line's words; `area` is the area the query named (parsed.area), if any. */
export function locationStatus(state: LocationState, area: string | null): string {
  switch (state.kind) {
    case "idle":
      return "";
    case "locating":
      return "Finding your location…";
    case "searching":
      return "Searching near you…";
    case "done": {
      if (state.loadingMore) return "Loading more results…";
      if (state.filtering) return "Searching near you…";
      const only = onlyPlaces(state.res);
      const close = state.res.prefer
        ? CLOSE_WORDS[state.res.prefer]
        : state.res.hints.includes("location_outside_city")
          ? ", which is far from every place here"
          : "";
      return (
        state.filterError ??
        state.res.notice?.message ??
        `These results now use your location${close}${only && `, ${only}`}.`
      );
    }
    case "denied":
    case "unavailable":
      return area ? LOCATION_OFF_AREA : LOCATION_OFF;
    case "failed":
      return state.message;
  }
}

type Geo = Pick<Geolocation, "getCurrentPosition">;

/** The browser's position, or why there is none. Our own timer covers a prompt left open. */
function locate(geo: Geo | undefined, timeoutMs: number): Promise<Coords | "denied" | "unavailable" | "timeout"> {
  if (!geo) return Promise.resolve("unavailable");
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve("timeout"), timeoutMs);
    geo.getCurrentPosition(
      (p) => {
        clearTimeout(timer);
        resolve({ lat: p.coords.latitude, lon: p.coords.longitude });
      },
      (e) => {
        clearTimeout(timer);
        // GeolocationPositionError codes: 1 permission denied, 2 unavailable, 3 timeout.
        resolve(e.code === 1 ? "denied" : e.code === 3 ? "timeout" : "unavailable");
      },
      { timeout: timeoutMs, maximumAge: 0 },
    );
  });
}

type Deps = { geolocation?: Geo; timeoutMs?: number; wanted?: () => boolean };
type Dispatch = (e: LocationEvent) => void;

/**
 * Ask for the position, then search from it. Returns the position when the search
 * worked, for "More results" and the filters, or null. Once `wanted` says no (another search took
 * over, or the page was left), it sends nothing: each search counts toward the day's budget.
 */
export async function searchNearMe(
  req: { q: string; city?: string; prefer?: Prefer } & Partial<FiltersOn>,
  dispatch: Dispatch,
  deps: Deps = { geolocation: globalThis.navigator?.geolocation },
): Promise<Coords | null> {
  dispatch({ type: "start" });
  const where = await locate(deps.geolocation, deps.timeoutMs ?? LOCATION_TIMEOUT_MS);
  if (typeof where === "string") {
    dispatch({ type: where });
    return null;
  }
  if (deps.wanted?.() === false) return null;
  dispatch({ type: "position" });
  const r = await searchWithLocation({ ...req, ...where });
  dispatch(r.ok ? { type: "result", res: r.data } : { type: "error", code: r.code, message: r.message });
  return r.ok ? where : null;
}

/** Another search from the same position: the next page, or other filters or another preference for
 *  close places (dispatch "more" or "filter" first). Whether it worked. */
export async function searchAgain(
  req: { q: string; city?: string; offset?: number; prefer?: Prefer } & FiltersOn,
  where: Coords,
  dispatch: Dispatch,
): Promise<boolean> {
  const r = await searchWithLocation({ ...req, ...where });
  dispatch(r.ok ? { type: "result", res: r.data } : { type: "error", code: r.code, message: r.message });
  return r.ok;
}
