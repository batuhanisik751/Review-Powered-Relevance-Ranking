// A place page's title and description, from its state (app/place/[...key]/page.tsx).

import type { Metadata } from "next";

import type { PlaceState } from "./data";
import { formatCategories } from "./format";

/** A place's name and what it is; a resting page (the database asleep) is kept out of
 * search engines, as it says nothing about the place. */
export function placeMetadata(state: PlaceState): Metadata {
  if (state.kind === "resting") return { title: "Place", robots: { index: false } };
  if (state.kind !== "place") return { title: "Place" };
  const { name, categories, address } = state.place;
  return { title: name, description: [formatCategories(categories), address].filter(Boolean).join(". ") };
}
