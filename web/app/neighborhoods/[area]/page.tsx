import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { AreaGuide } from "@/components/area/AreaGuide";
import { AreaResting } from "@/components/area/AreaResting";
import { areaMetadata } from "@/lib/site/area-meta";
import { areaBySlug, BUILD_AREA } from "@/lib/site/areas";
import { cachedArea } from "@/lib/site/cached";

// As a place's page (app/place/[...key]/page.tsx): it arrives whole, is made on its first visit
// and then served from the cache, and the build makes only the 404 of BUILD_AREA, which loadArea
// answers without the database.
export const instant = false;
export const ensureStatic = "navigation";

export function generateStaticParams(): { area: string }[] {
  return [{ area: BUILD_AREA }];
}

export async function generateMetadata({ params }: PageProps<"/neighborhoods/[area]">): Promise<Metadata> {
  const { area: slug } = await params;
  return areaMetadata(areaBySlug(slug), null, (await cachedArea(slug)).kind === "resting");
}

export default async function AreaPage({ params }: PageProps<"/neighborhoods/[area]">) {
  const { area: slug } = await params;
  const area = areaBySlug(slug);
  const state = await cachedArea(slug);
  if (!area || state.kind === "missing") notFound();
  if (state.kind === "resting") return <AreaResting title={area.name} />;
  return <AreaGuide area={area} state={state} />;
}
