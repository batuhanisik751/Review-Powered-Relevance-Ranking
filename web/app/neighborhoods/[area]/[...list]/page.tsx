import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { AreaListing } from "@/components/area/AreaListing";
import { AreaResting } from "@/components/area/AreaResting";
import { areaMetadata } from "@/lib/site/area-meta";
import { areaBySlug, BUILD_AREA, listFromPath, listTitle } from "@/lib/site/areas";
import { cachedAreaList } from "@/lib/site/cached";

// Made and kept as the neighborhood's own page is (../page.tsx).
export const instant = false;
export const ensureStatic = "navigation";

type Props = PageProps<"/neighborhoods/[area]/[...list]">;

export function generateStaticParams(): { area: string; list: string[] }[] {
  return [{ area: BUILD_AREA, list: ["restaurants"] }];
}

/** The page's area, list and page number with what they hold; null for an address of none. */
async function load(params: Props["params"]) {
  const { area: slug, list: path } = await params;
  const area = areaBySlug(slug);
  const asked = listFromPath(path);
  if (!area || !asked) return null;
  return { area, ...asked, state: await cachedAreaList(slug, asked.list, asked.page) };
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const found = await load(params);
  if (!found || found.state.kind === "missing") return areaMetadata(null);
  return areaMetadata(found.area, { list: found.list, page: found.page }, found.state.kind === "resting");
}

export default async function AreaListPage({ params }: Props) {
  const found = await load(params);
  if (!found || found.state.kind === "missing") notFound();
  const { area, list, state } = found;
  if (state.kind === "resting") return <AreaResting title={listTitle(area, list)} />;
  return <AreaListing area={area} list={list} state={state} />;
}
