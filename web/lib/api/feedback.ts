import type { Pool } from "pg";
import { z } from "zod";

import { liveVersion } from "@/lib/db";
import { IndexNotReady } from "@/lib/search/errors";

import { ApiError } from "./errors";
import { isPlaceKey, MAX_KEY_CHARS } from "./place";
import { queryText } from "./schemas";

/** The most votes kept (decision 6.1): far below the free database's room. */
export const FEEDBACK_MAX_ROWS = 50_000;

export type FeedbackInput = { q: string; place: string; vote: "up" | "down" };

const feedbackBody = z.object(
  {
    q: queryText,
    place: z
      .string({ error: "place must be a place key" })
      .refine(isPlaceKey, `place must be a place key of 1 to ${MAX_KEY_CHARS} characters`),
    vote: z.enum(["up", "down"], { error: 'vote must be "up" or "down"' }),
  },
  { error: "the body must be a JSON object" },
);

/** The vote in a POST body; anything else sent along (a location, say) is dropped. */
export function feedbackFromBody(body: unknown): FeedbackInput {
  return feedbackBody.parse(body);
}

/**
 * Store one anonymous vote on a place of the live version: the query, the place key, up
 * or down, and the time. Refused once the table holds maxRows votes.
 */
export async function recordFeedback(
  db: Pool,
  input: FeedbackInput,
  maxRows: number = FEEDBACK_MAX_ROWS,
): Promise<void> {
  const live = await liveVersion(db);
  if (!live) throw new IndexNotReady("no live index version yet");
  const known = await db.query("select 1 from place where index_version = $1 and key = $2", [
    live.id,
    input.place,
  ]);
  if (known.rows.length === 0) throw new ApiError(422, "unknown_place", "No place has that key.");
  // One statement, so the count and the insert see the same table (a few concurrent
  // votes may pass the cap together; that's fine).
  const { rowCount } = await db.query(
    `insert into feedback (query, place_key, vote)
     select $1, $2, $3 where (select count(*) from feedback) < $4`,
    [input.q, input.place, input.vote === "up" ? 1 : -1, maxRows],
  );
  if (rowCount === 0) {
    throw new ApiError(503, "feedback_full", "Feedback is full for now. Thank you all the same.");
  }
}
