import type { Pool } from "pg";

import { liveVersion } from "@/lib/db";
import { IndexNotReady } from "@/lib/search/errors";

export type Health = {
  status: "ok";
  db: "ok";
  indexVersion: number;
  dataAsOf: Record<string, string>;
};

/** The live version and its data dates; throws while there is none or the database is down. */
export async function health(db: Pool): Promise<Health> {
  const live = await liveVersion(db);
  if (!live) throw new IndexNotReady("no live index version yet");
  return { status: "ok", db: "ok", indexVersion: live.id, dataAsOf: live.dataAsOf };
}
