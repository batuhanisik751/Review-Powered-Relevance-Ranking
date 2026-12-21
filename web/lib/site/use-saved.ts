"use client";

import { useSyncExternalStore } from "react";

import { readSaved, type SavedPlace, subscribeSaved } from "./saved";

/** The places saved in this browser, newest first; null while rendering on the server, which
 *  can't know them. */
export function useSaved(): SavedPlace[] | null {
  return useSyncExternalStore(subscribeSaved, readSaved, () => null);
}
