import { NextRequest } from "next/server";
import type { Pool } from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, inject, it, vi } from "vitest";

import { createPool } from "@/lib/db";

import { POST } from "@/app/api/v1/feedback/route";

import { ApiError, errorResponse } from "./errors";
import { FEEDBACK_MAX_PER_DAY, FEEDBACK_MAX_ROWS, recordFeedback } from "./feedback";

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
    const a = await send({ q: "pizza", place: "overture:seed-pizza", vote: "up" });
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
    const a = await send({ q: "  vegan burger ", place: "overture:seed-burger", vote: "down", lat: 42.36, lon: -71.05, ip: "x" });
    expect(a.status).toBe(204);
    const { rows } = await seeded.query("select query, place_key, vote from feedback");
    expect(rows).toEqual([{ query: "vegan burger", place_key: "overture:seed-burger", vote: -1 }]);
  });

  it("vote must be up or down", async () => {
    for (const vote of ["sideways", 1, null, undefined]) {
      const a = await send({ q: "pizza", place: "overture:seed-pizza", vote });
      expect(a.status, String(vote)).toBe(422);
      expect(a.body.error.code).toBe("validation_failed");
    }
    for (const bad of [{ place: "overture:seed-pizza", vote: "up" }, { q: "pizza", vote: "up" }, { q: "x".repeat(201), place: "overture:seed-pizza", vote: "up" }]) {
      expect((await send(bad)).status, JSON.stringify(bad).slice(0, 40)).toBe(422);
    }
    expect((await seeded.query("select count(*)::int as n from feedback")).rows[0].n).toBe(0);
  });

  it("unknown place gives 422", async () => {
    const a = await send({ q: "pizza", place: "overture:nope", vote: "up" });
    expect(a.status).toBe(422);
    expect(a.body.error.code).toBe("unknown_place");
  });

  it("feedback past the cap is refused", async () => {
    expect(FEEDBACK_MAX_ROWS).toBe(50_000);
    const input = { q: "pizza", place: "overture:seed-pizza", vote: "up" as const };
    await recordFeedback(seeded, input, { total: 2 });
    await recordFeedback(seeded, input, { total: 2 });
    const full = await recordFeedback(seeded, input, { total: 2 }).catch((err: unknown) => err);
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
    const input = { q: "pizza", place: "overture:seed-pizza", vote: "down" as const };
    await recordFeedback(seeded, input, { perDay: 2 });
    await recordFeedback(seeded, input, { perDay: 2 });
    const full = await recordFeedback(seeded, input, { perDay: 2 }).catch((err: unknown) => err);
    expect(full).toBeInstanceOf(ApiError);
    expect((full as ApiError).code).toBe("feedback_full");
    expect((full as ApiError).message).toMatch(/today/);
    await seeded.query("update feedback set created_at = now() - interval '25 hours'");
    await recordFeedback(seeded, input, { perDay: 2 }); // a day on, votes are taken again
    expect((await seeded.query("select count(*)::int as n from feedback")).rows[0].n).toBe(3);
  });
});
