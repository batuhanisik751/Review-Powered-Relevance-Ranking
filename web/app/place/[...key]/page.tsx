import type { Metadata } from "next";
import { notFound, permanentRedirect } from "next/navigation";

import { PlaceDetails } from "@/components/place/PlaceDetails";
import { PlaceResting } from "@/components/place/PlaceResting";
import { cachedPlace, cachedRatings, cachedSimilar } from "@/lib/site/cached";
import { BUILD_PLACE_KEY } from "@/lib/site/data";
import { placeMetadata } from "@/lib/site/place-meta";

// The page arrives whole, as /search does: a loading boundary would stream it behind a
// placeholder that only scripts swap out, and without JavaScript the visitor would see
// "Loading this place…" for ever.
export const instant = false;

// Each place page is rendered on its first visit, the visitor waiting for the whole page, and
// then served from the cache (docs/PLAN.md 9.0); the build fails if anything here reads
// uncached data. Next needs one key at build: BUILD_PLACE_KEY, which loadPlace answers as
// missing without the database (CI builds on one with no tables), so the build makes its 404.
export const ensureStatic = "navigation";

export function generateStaticParams(): { key: string[] }[] {
  return [{ key: [BUILD_PLACE_KEY] }];
}

export async function generateMetadata({ params }: PageProps<"/place/[...key]">): Promise<Metadata> {
  return placeMetadata(await cachedPlace((await params).key));
}

export default async function PlacePage({ params }: PageProps<"/place/[...key]">) {
  const state = await cachedPlace((await params).key);
  if (state.kind === "moved") permanentRedirect(state.to);
  if (state.kind === "missing") notFound();
  if (state.kind === "resting") return <PlaceResting />;
  // The ratings are kept with the page, and expired at once by a new one on this place (decision F.25).
  const { key } = state.place;
  const [ratings, similar] = await Promise.all([cachedRatings([key]), cachedSimilar(key)]);
  return <PlaceDetails place={state.place} rating={ratings?.[key] ?? null} similar={similar} />;
}
