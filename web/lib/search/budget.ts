// The daily budget of full searches (decision 8.10, docs/PLAN.md 9.0). A search that would
// run the embedding model claims one unit first; past fullSearchesPerDay it serves keyword
// matches until midnight UTC and never loads the model. The count is kept in Postgres
// (search_budget), so every function instance shares one.

import type { Pool } from "pg";

import usage from "../../../config/usage.json";

/** A limit from config/usage.json, which must be a whole number of 0 or more. */
export function wholeNumber(name: string, value: unknown): number {
  if (!Number.isSafeInteger(value) || (value as number) < 0) {
    throw new Error(`config/usage.json: ${name} must be a whole number of 0 or more`);
  }
  return value as number;
}

export const FULL_SEARCHES_PER_DAY = wholeNumber("fullSearchesPerDay", usage.fullSearchesPerDay);
export const KEYWORD_ONLY_FLOOD_PER_DAY = wholeNumber("keywordOnlyFloodPerDay", usage.keywordOnlyFloodPerDay);

/** The date in UTC (YYYY-MM-DD): the budget's day, whatever the database's time zone. */
export function utcDay(now: Date): string {
  return now.toISOString().slice(0, 10);
}

export type Claim = { used: number; limit: number; full: boolean };
export type BudgetDay = { day: string; used: number; limit: number };

/** Counts one search on the day, and says whether it may run in full. One statement, so
 * claims that arrive together never lose a count. */
export async function claimSearch(db: Pool, day: string, limit = FULL_SEARCHES_PER_DAY): Promise<Claim> {
  const { rows } = await db.query<{ used: number }>(
    "insert into search_budget (day, used) values ($1, 1) " +
      "on conflict (day) do update set used = search_budget.used + 1 returning used",
    [day],
  );
  const used = Number(rows[0].used);
  return { used, limit, full: used <= limit };
}

/** The day's count so far (0 before the first search). */
/** Whether this connection's role can count searches. After `engine db migrate` without
 * `grant-site`, default privileges let the site role read search_budget but not add to it. */
export async function canClaim(db: Pool): Promise<boolean> {
  const { rows } = await db.query<{ can: boolean }>(
    "select has_table_privilege('search_budget', 'INSERT') and has_table_privilege('search_budget', 'UPDATE') as can",
  );
  return rows[0].can;
}

export async function budgetToday(db: Pool, day: string, limit = FULL_SEARCHES_PER_DAY): Promise<BudgetDay> {
  const { rows } = await db.query<{ used: number }>("select used from search_budget where day = $1", [day]);
  return { day, used: rows.length ? Number(rows[0].used) : 0, limit };
}
