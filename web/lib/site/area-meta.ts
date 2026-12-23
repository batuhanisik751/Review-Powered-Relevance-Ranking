// The neighborhood pages' titles and descriptions (app/neighborhoods).

import type { Metadata } from "next";

import { type AreaPage, inSentence, listTitle } from "./areas";

/** For an area's page, or a page of one of its lists. A resting page (the database asleep) is kept
 *  out of search engines, as a place's is (place-meta.ts). */
export function areaMetadata(
  area: AreaPage | null,
  list: { list: string; page: number } | null = null,
  resting = false,
): Metadata {
  if (!area) return { title: "Neighborhood" };
  const where = `${inSentence(area)}, ${area.kind === "town" ? "Massachusetts" : "Boston"}`;
  const title = list ? listTitle(area, list.list) + (list.page > 1 ? `, page ${list.page}` : "") : area.name;
  const description = list ? `${title}, A to Z.` : `Places to eat and drink in ${where}, on a map and by kind.`;
  return { title, description, ...(resting && { robots: { index: false } }) };
}
