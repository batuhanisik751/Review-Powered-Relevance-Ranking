import type { Pool } from "pg";

import { liveVersion } from "@/lib/db";
import { modelReady } from "@/lib/embed";
import { IndexNotReady } from "@/lib/search/errors";

export type Health = {
  status: "ok";
  db: "ok";
  indexVersion: number;
  dataAsOf: Record<string, string>;
  embedModel: string;
  // keyword_only: the live version's model isn't configured or its files aren't in this
  // deployment, so every search falls back to keyword matches (decision 8.5).
  search: "hybrid" | "keyword_only";
};

/** The live version, its data dates and whether search can use its model; throws while
 * there is no live version or the database is down. */
export async function health(db: Pool): Promise<Health> {
  const live = await liveVersion(db);
  if (!live) throw new IndexNotReady("no live index version yet");
  return {
    status: "ok",
    db: "ok",
    indexVersion: live.id,
    dataAsOf: live.dataAsOf,
    embedModel: live.embedModel,
    search: modelReady(live.embedModel) ? "hybrid" : "keyword_only",
  };
}
