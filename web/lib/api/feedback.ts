import type { Pool } from "pg";
import { z } from "zod";

import { liveVersion } from "@/lib/db";
import { IndexNotReady } from "@/lib/search/errors";

import { ApiError } from "./errors";
import { isPlaceKey, MAX_KEY_CHARS, resolvePlace } from "./place";
import { queryText } from "./schemas";
import { isVoteToken, votesOn } from "./vote";

/** The most votes kept (decision 6.1): far below the free database's room. */
export const FEEDBACK_MAX_ROWS = 50_000;
/** The most votes taken in any 24 hours, so a burst of spam costs a day, not the table. */
export const FEEDBACK_MAX_PER_DAY = 500;

export type FeedbackInput = { q: string; place: string; vote: "up" | "down" };

const feedbackBody = z.object(
  {
    q: queryText,
    place: z
      .string({ error: "place must be a place key" })
      .refine(isPlaceKey, `place must be a place key of 1 to ${MAX_KEY_CHARS} characters`),
    vote: z.enum(["up", "down"], { error: 'vote must be "up" or "down"' }),
    token: z.string({ error: "token must be the voteToken of the search result" }),
  },
  { error: "the body must be a JSON object" },
);

/**
 * The vote in a POST body, checked against the token its search result carried; anything
 * else sent along (a location, say) is dropped.
 */
export function feedbackFromBody(body: unknown): FeedbackInput {
  if (!votesOn()) throw new ApiError(503, "feedback_off", "Feedback isn't switched on.");
  const { q, place, vote, token } = feedbackBody.parse(body);
  if (!isVoteToken(q, place, token)) {
    throw new ApiError(
      422,
      "validation_failed",
      "token: send the voteToken that this place's search result carried, with that search's query",
    );
  }
  return { q, place, vote };
}

/**
 * Store one anonymous vote on a place of the live version: the query, the place key (a
 * merged key counts for the place it went into), up or down, and the time. The same vote
 * again within 24 hours is taken but not stored twice. Refused once the table holds
 * `total` votes, or `perDay` came in during the last 24 hours.
 */
export async function recordFeedback(
  db: Pool,
  input: FeedbackInput,
  { total = FEEDBACK_MAX_ROWS, perDay = FEEDBACK_MAX_PER_DAY }: { total?: number; perDay?: number } = {},
): Promise<void> {
  const live = await liveVersion(db);
  if (!live) throw new IndexNotReady("no live index version yet");
  const found = await resolvePlace(db, live.id, input.place);
  if (!found) throw new ApiError(422, "unknown_place", "No place has that key.");
  // One statement, so the counts and the insert see the same table (a few concurrent
  // votes may pass a cap together; that's fine).
  const { rows } = await db.query<{ today: string; added: string; repeat: boolean }>(
    `with counts as (
       select count(*) as total,
              count(*) filter (where created_at > now() - interval '1 day') as today,
              count(*) filter (where created_at > now() - interval '1 day'
                               and query = $1 and place_key = $2 and vote = $3) > 0 as repeat
       from feedback
     ), added as (
       insert into feedback (query, place_key, vote)
       select $1, $2, $3 from counts where not repeat and total < $4 and today < $5
       returning 1
     )
     select today, repeat, (select count(*) from added) as added from counts`,
    [input.q, found.key, input.vote === "up" ? 1 : -1, total, perDay],
  );
  if (rows[0].repeat) return;
  if (Number(rows[0].added) === 0) {
    const when = Number(rows[0].today) >= perDay ? "today" : "for now";
    throw new ApiError(503, "feedback_full", `Feedback is full ${when}. Thank you all the same.`);
  }
}
