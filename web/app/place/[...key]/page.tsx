import type { Metadata } from "next";
import { notFound, permanentRedirect } from "next/navigation";

import { PlaceDetails } from "@/components/place/PlaceDetails";
import { SearchStates } from "@/components/results/SearchStates";
import { loadPlace } from "@/lib/site/data";
import { formatCategories } from "@/lib/site/format";

// The page arrives whole, as /search does: a loading boundary would stream it behind a
// placeholder that only scripts swap out, and without JavaScript the visitor would see
// "Loading this place…" for ever.
export const instant = false;

export async function generateMetadata({ params }: PageProps<"/place/[...key]">): Promise<Metadata> {
  const state = await loadPlace((await params).key);
  if (state.kind !== "place") return { title: "Place" };
  const { name, categories, address } = state.place;
  return { title: name, description: [formatCategories(categories), address].filter(Boolean).join(". ") };
}

export default async function PlacePage({ params }: PageProps<"/place/[...key]">) {
  const state = await loadPlace((await params).key);
  if (state.kind === "moved") permanentRedirect(state.to);
  if (state.kind === "missing") notFound();
  if (state.kind === "resting") return <SearchStates state={state} />;
  return <PlaceDetails place={state.place} />;
}
