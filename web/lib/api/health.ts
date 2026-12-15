import type { Pool } from "pg";

import { errorLogLine, liveVersion } from "@/lib/db";
import { modelReady } from "@/lib/embed";
import { budgetToday, canClaim, utcDay, type BudgetDay } from "@/lib/search/budget";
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
  // The day's searches against the budget of full ones (docs/PLAN.md 9.0); null when the
  // count can't be read (migration 0006 not on the database), which the health check flags.
  searchBudget: BudgetDay | null;
  // The UTC day before's, so a flood late in a day is seen even when the day's last
  // scheduled check was dropped (E91); null when today's is.
  searchBudgetYesterday: BudgetDay | null;
};

const DAY_MS = 86_400_000;

/** The live version, its data dates, whether search can use its model and the day's count
 * of searches (the UTC day of `now`, and the day before); throws while there is no live
 * version or the database is down. */
export async function health(db: Pool, now: Date = new Date()): Promise<Health> {
  const live = await liveVersion(db);
  if (!live) throw new IndexNotReady("no live index version yet");
  let searchBudget: BudgetDay | null = null;
  let searchBudgetYesterday: BudgetDay | null = null;
  try {
    if (await canClaim(db)) {
      searchBudget = await budgetToday(db, utcDay(now));
      searchBudgetYesterday = await budgetToday(db, utcDay(new Date(now.getTime() - DAY_MS)));
    } else {
      console.error("health: no search budget: the site can't add to search_budget (run engine db grant-site)");
    }
  } catch (err) {
    console.error("health: no search budget:", errorLogLine(err));
  }
  return {
    status: "ok",
    db: "ok",
    indexVersion: live.id,
    dataAsOf: live.dataAsOf,
    embedModel: live.embedModel,
    search: modelReady(live.embedModel) ? "hybrid" : "keyword_only",
    searchBudget,
    searchBudgetYesterday,
  };
}
