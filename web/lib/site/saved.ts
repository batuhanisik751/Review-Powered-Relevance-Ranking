// Saved places (decision F.26): "Want to try" and "Been" lists in this browser's localStorage and
// nowhere else, so the site never learns them. Each entry holds what the lists show, so opening
// them asks the site for nothing. Whatever comes out of storage may be old, broken or edited by
// hand, so it is checked entry by entry. The hook is in use-saved.ts.

import { isPlaceKey } from "@/lib/keys";

export type SavedList = "want" | "been";
export const LIST_NAMES: Record<SavedList, string> = { want: "Want to try", been: "Been" };

/** What a list shows of a place. */
export type PlaceCard = { key: string; name: string; categories: string[]; address: string | null };
export type SavedPlace = PlaceCard & { list: SavedList; at: number /* when saved, ms */ };

/** "off": the browser won't keep it (private browsing, storage blocked or out of room). */
export type SaveOutcome = "saved" | "full" | "off";

export const SAVED_KEY = "bostonbites-saved";
const SAVED_EVENT = "bostonbites-saved";
const VERSION = 1;
export const MAX_SAVED = 500;

const NONE: SavedPlace[] = [];

const isText = (v: unknown): v is string => typeof v === "string" && v.length > 0;

function toSaved(v: unknown): SavedPlace | null {
  if (typeof v !== "object" || v === null) return null;
  const { key, name, categories, address, list, at } = v as Record<string, unknown>;
  if (!isText(key) || !isPlaceKey(key) || !isText(name)) return null;
  if (!Array.isArray(categories) || !categories.every((c) => typeof c === "string")) return null;
  if (address !== null && typeof address !== "string") return null;
  if (list !== "want" && list !== "been") return null;
  if (typeof at !== "number" || !Number.isFinite(at)) return null;
  return { key, name, categories, address, list, at };
}

/** The places in a stored value, newest first, one entry per place; none for anything unreadable. */
export function parseSaved(raw: string | null): SavedPlace[] {
  if (!raw) return [];
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return [];
  }
  const { v, places } = (data ?? {}) as { v?: unknown; places?: unknown };
  if (v !== VERSION || !Array.isArray(places)) return [];
  const seen = new Set<string>();
  return places
    .map(toSaved)
    .filter((p) => p !== null)
    .sort((a, b) => b.at - a.at)
    .filter((p) => !seen.has(p.key) && seen.add(p.key))
    .slice(0, MAX_SAVED);
}

let last: { raw: string | null; places: SavedPlace[] } = { raw: null, places: NONE };

/** Every saved place, newest first: the same array until the stored value changes. */
export function readSaved(): SavedPlace[] {
  let raw: string | null;
  try {
    raw = localStorage.getItem(SAVED_KEY);
  } catch {
    raw = null;
  }
  if (raw !== last.raw) last = { raw, places: raw ? parseSaved(raw) : NONE };
  return last.places;
}

function write(places: SavedPlace[]): SaveOutcome {
  try {
    localStorage.setItem(SAVED_KEY, JSON.stringify({ v: VERSION, places }));
  } catch {
    return "off";
  }
  window.dispatchEvent(new Event(SAVED_EVENT));
  return "saved";
}

/** Just what a list shows of a result or a place, so nothing else is kept or sent to the browser
 *  with the buttons. */
export function placeCard({ key, name, categories, address }: PlaceCard): PlaceCard {
  return { key, name, categories, address };
}

const newestFirst = (places: SavedPlace[]) => [...places].sort((a, b) => b.at - a.at);

function entryFor(place: PlaceCard, list: SavedList, at: number): SavedPlace {
  return { ...placeCard(place), list, at };
}

/** Put a place in a list, moving it there if it was in the other. Each change starts from what
 *  is stored now, so one made in another tab isn't lost. */
export function savePlace(place: PlaceCard, list: SavedList, at = Date.now()): SaveOutcome {
  const others = readSaved().filter((p) => p.key !== place.key);
  if (others.length >= MAX_SAVED) return "full";
  return write(newestFirst([entryFor(place, list, at), ...others]));
}

/** Add several places to a list, in the order given. Those already saved stay where they are;
 *  past the limit, the first ones that fit are added. */
export function savePlaces(
  places: PlaceCard[],
  list: SavedList,
  at = Date.now(),
): { outcome: SaveOutcome; added: number } {
  const now = readSaved();
  const have = new Set(now.map((p) => p.key));
  const fresh = places.filter((p) => !have.has(p.key));
  const fit = fresh.slice(0, MAX_SAVED - now.length);
  if (fit.length > 0) {
    const outcome = write(newestFirst([...fit.map((p, i) => entryFor(p, list, at - i)), ...now]));
    if (outcome !== "saved") return { outcome, added: 0 };
  }
  return { outcome: fit.length < fresh.length ? "full" : "saved", added: fit.length };
}

export function removePlace(key: string): SaveOutcome {
  return write(readSaved().filter((p) => p.key !== key));
}

/** Put an entry back as it was, in its list and at its spot (Undo). */
export function restorePlace(old: SavedPlace): SaveOutcome {
  const others = readSaved().filter((p) => p.key !== old.key);
  if (others.length >= MAX_SAVED) return "full";
  return write(newestFirst([old, ...others]));
}

/** Calls `onChange` when a place is saved, moved or removed, here or in another tab; returns the
 *  unsubscribe. */
export function subscribeSaved(onChange: () => void): () => void {
  const other = (e: Event) => {
    const { key } = e as StorageEvent;
    if (key === SAVED_KEY || key === null) onChange(); // null: all storage was cleared
  };
  window.addEventListener(SAVED_EVENT, onChange);
  window.addEventListener("storage", other);
  return () => {
    window.removeEventListener(SAVED_EVENT, onChange);
    window.removeEventListener("storage", other);
  };
}

/** One spot in a list on the Saved page: a place, or the note left where one was. */
export type Slot = { place: SavedPlace; left: null | "removed" | SavedList };

/**
 * The spots of one list: its places, and a note where a place left it during this visit (`left`
 * holds those entries as they were), so nothing jumps under the visitor and Undo is at hand.
 */
export function slotsFor(places: SavedPlace[], left: SavedPlace[], list: SavedList): Slot[] {
  const listOf = new Map(places.map((p) => [p.key, p.list]));
  const notes = left
    .filter((p) => p.list === list && listOf.get(p.key) !== list)
    .map((place): Slot => ({ place, left: listOf.get(place.key) ?? "removed" }));
  const here = places.filter((p) => p.list === list).map((place): Slot => ({ place, left: null }));
  return [...here, ...notes].sort((a, b) => b.place.at - a.place.at);
}
