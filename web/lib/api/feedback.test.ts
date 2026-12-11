import { NextRequest } from "next/server";
import type { Pool } from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, inject, it, vi } from "vitest";

import { createPool } from "@/lib/db";

import { POST } from "@/app/api/v1/feedback/route";

import { ApiError, errorResponse } from "./errors";
import { FEEDBACK_MAX_PER_DAY, FEEDBACK_MAX_ROWS, recordFeedback } from "./feedback";
import { voteToken } from "./vote";

import { rolledBack } from "../../tests/rolled-back";

const state = vi.hoisted(() => ({ db: undefined as Pool | undefined }));
vi.mock("@/lib/db", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/db")>();
  return { ...real, getPool: () => state.db };
});

let seeded: Pool;

beforeAll(() => {
  seeded = createPool(inject("databaseUrl"));
  state.db = seeded;
});

afterEach(async () => {
  vi.restoreAllMocks();
  await seeded.query("delete from feedback");
});

afterAll(async () => {
  await seeded.end();
});

/** body with the token its search result would carry (for its q, trimmed, and place). */
function signed(body: Record<string, unknown>) {
  const { q, place } = body;
  return typeof q === "string" && typeof place === "string" ? { ...body, token: voteToken(q.trim(), place) } : body;
}

async function send(body: unknown) {
  const res = await POST(
    new NextRequest("http://localhost/api/v1/feedback", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  );
  const text = await res.text();
  return { status: res.status, cache: res.headers.get("cache-control"), body: text ? JSON.parse(text) : null };
}

describe("feedback", () => {
  it("feedback is 204 and not cached", async () => {
    const a = await send(signed({ q: "pizza", place: "overture:seed-pizza", vote: "up" }));
    expect(a.status).toBe(204);
    expect(a.cache).toBe("no-store");
    expect(a.body).toBeNull();
  });

  it("feedback stores only what it says", async () => {
    const { rows: columns } = await seeded.query(
      "select column_name from information_schema.columns where table_name = 'feedback' order by ordinal_position",
    );
    expect(columns.map((c) => c.column_name)).toEqual(["id", "created_at", "query", "place_key", "vote"]);
    // A location or anything else sent along is dropped, never stored.
    const a = await send(signed({ q: "  vegan burger ", place: "overture:seed-burger", vote: "down", lat: 42.36, lon: -71.05, ip: "x" }));
    expect(a.status).toBe(204);
    const { rows } = await seeded.query("select query, place_key, vote from feedback");
    expect(rows).toEqual([{ query: "vegan burger", place_key: "overture:seed-burger", vote: -1 }]);
  });

  it("vote must be up or down", async () => {
    for (const vote of ["sideways", 1, null, undefined]) {
      const a = await send(signed({ q: "pizza", place: "overture:seed-pizza", vote }));
      expect(a.status, String(vote)).toBe(422);
      expect(a.body.error.code).toBe("validation_failed");
    }
    for (const bad of [{ place: "overture:seed-pizza", vote: "up" }, { q: "pizza", vote: "up" }, { q: "x".repeat(201), place: "overture:seed-pizza", vote: "up" }]) {
      expect((await send(signed(bad))).status, JSON.stringify(bad).slice(0, 40)).toBe(422);
    }
    expect((await seeded.query("select count(*)::int as n from feedback")).rows[0].n).toBe(0);
  });

  it("unknown place gives 422", async () => {
    const a = await send(signed({ q: "pizza", place: "overture:nope", vote: "up" }));
    expect(a.status).toBe(422);
    expect(a.body.error.code).toBe("unknown_place");
  });

  it("feedback past the cap is refused", async () => {
    expect(FEEDBACK_MAX_ROWS).toBe(50_000);
    const input = (n: number) => ({ q: `pizza ${n}`, place: "overture:seed-pizza", vote: "up" as const });
    await recordFeedback(seeded, input(1), { total: 2 });
    await recordFeedback(seeded, input(2), { total: 2 });
    const full = await recordFeedback(seeded, input(3), { total: 2 }).catch((err: unknown) => err);
    expect(full).toBeInstanceOf(ApiError);
    const res = errorResponse(full);
    expect(res.status).toBe(503);
    expect((await res.json()).error.code).toBe("feedback_full");
    expect(res.headers.get("retry-after")).toBeNull(); // not a wait-and-retry
    expect((await seeded.query("select count(*)::int as n from feedback")).rows[0].n).toBe(2);
  });

  it("a burst of feedback stops for the day, not for good", async () => {
    // Review finding: one bot could fill the table for good. A day's cap bounds a burst.
    expect(FEEDBACK_MAX_PER_DAY).toBe(500);
    const input = (n: number) => ({ q: `pizza ${n}`, place: "overture:seed-pizza", vote: "down" as const });
    await recordFeedback(seeded, input(1), { perDay: 2 });
    await recordFeedback(seeded, input(2), { perDay: 2 });
    const full = await recordFeedback(seeded, input(3), { perDay: 2 }).catch((err: unknown) => err);
    expect(full).toBeInstanceOf(ApiError);
    expect((full as ApiError).code).toBe("feedback_full");
    expect((full as ApiError).message).toMatch(/today/);
    await seeded.query("update feedback set created_at = now() - interval '25 hours'");
    await recordFeedback(seeded, input(4), { perDay: 2 }); // a day on, votes are taken again
    expect((await seeded.query("select count(*)::int as n from feedback")).rows[0].n).toBe(3);
  });

  it("a vote needs the token its search result carried", async () => {
    // Review finding: any query could be paired with any place.
    const vote = { q: "dentist", place: "overture:seed-pizza", vote: "down" };
    expect((await send(vote)).status).toBe(422); // no token
    const other = await send({ ...vote, token: voteToken("pizza", "overture:seed-pizza") });
    expect(other.status).toBe(422);
    expect(other.body.error.message).toContain("token");
    expect((await send({ ...vote, token: "x".repeat(22) })).status).toBe(422);
    expect((await send(signed(vote))).status).toBe(204);
  });

  it("the same vote twice in a day is stored once", async () => {
    const vote = signed({ q: "pizza", place: "overture:seed-pizza", vote: "up" });
    expect((await send(vote)).status).toBe(204);
    expect((await send(vote)).status).toBe(204);
    expect((await seeded.query("select count(*)::int as n from feedback")).rows[0].n).toBe(1);
    expect((await send({ ...vote, vote: "down" })).status).toBe(204); // a changed mind counts
    await seeded.query("update feedback set created_at = now() - interval '25 hours'");
    expect((await send(vote)).status).toBe(204);
    expect((await seeded.query("select count(*)::int as n from feedback")).rows[0].n).toBe(3);
  });

  it("a vote on a merged key counts for the place it went into", async () => {
    await rolledBack(seeded, async (db) => {
      const { rows } = await db.query(
        "select p.id, p.index_version from place p join index_version v on v.id = p.index_version " +
          "and v.status = 'live' where p.key = 'overture:seed-pizza'",
      );
      await db.query(
        "insert into place_source (place_id, index_version, source_id, source_place_id) values ($1, $2, 'osm', 'node/4242')",
        [rows[0].id, rows[0].index_version],
      );
      state.db = db; // the route's getPool()
      try {
        expect((await send(signed({ q: "pizza", place: "osm:node/4242", vote: "up" }))).status).toBe(204);
        const stored = await db.query("select place_key from feedback");
        expect(stored.rows).toEqual([{ place_key: "overture:seed-pizza" }]);
      } finally {
        state.db = seeded;
      }
    });
  });

  it("production without FEEDBACK_SECRET takes no votes", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("FEEDBACK_SECRET", "");
    try {
      const a = await send({ q: "pizza", place: "overture:seed-pizza", vote: "up", token: "x" });
      expect(a.status).toBe(503);
      expect(a.body.error.code).toBe("feedback_off");
      expect(voteToken("pizza", "overture:seed-pizza")).toBeNull();
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
