import { connection } from "next/server";

import { loadCities } from "@/lib/site/data";

import { SiteFooter } from "./SiteFooter";

/** The footer with the live index's data dates, read at request time (never at build). */
export async function LiveFooter() {
  await connection();
  const cities = await loadCities();
  return <SiteFooter dates={cities?.[0]?.dataAsOf ?? null} />;
}
