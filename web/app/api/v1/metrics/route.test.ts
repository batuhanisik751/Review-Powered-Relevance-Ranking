import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { NextRequest } from "next/server";
import { describe, expect, it, vi } from "vitest";

import { CDN_DAY } from "@/lib/api/cache";

import { GET } from "./route";

vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  connection: async () => {},
}));
// /metrics never touches the database.
vi.mock("@/lib/db", () => ({
  getPool: () => {
    throw new Error("metrics must not use the database");
  },
}));

const FILE = fileURLToPath(new URL("../../../../data/metrics.json", import.meta.url));

describe("GET /api/v1/metrics", () => {
  it("metrics serves the file without the database", async () => {
    const res = await GET(new NextRequest("http://localhost/api/v1/metrics"));
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe(CDN_DAY);
    const body = await res.json();
    expect(body).toEqual(JSON.parse(readFileSync(FILE, "utf8")));
    // Pending until the first real eval run writes it; then each split's summary.
    if (body.status === "pending") expect(body).toEqual({ status: "pending" });
    else expect(body.status).toBe("ready");
  });

  it("a ready file carries, per split, nDCG@10 by intent and the worst queries", async () => {
    const body = await (await GET(new NextRequest("http://localhost/api/v1/metrics"))).json();
    if (body.status === "pending") return; // checked from the first real eval run on
    type Split = {
      systems: { system: string }[];
      byIntent: { intent: string; queries: number; systems: object }[];
      worst: { queryId: string; text: string; ndcg10: number }[];
    };
    for (const split of Object.values(body.splits) as Split[]) {
      const systems = split.systems.map((s) => s.system).sort();
      // engine/eval/queries.py INTENTS, in order.
      const intents = ["cuisine", "attribute", "vibe", "dish", "location", "combined"];
      expect(split.byIntent.map((b) => b.intent)).toEqual(intents);
      for (const b of split.byIntent) expect(Object.keys(b.systems).sort()).toEqual(systems);
      expect(split.worst.length).toBeLessThanOrEqual(5);
      for (const w of split.worst) expect(Object.keys(w).sort()).toEqual(["ndcg10", "queryId", "text"]);
    }
  });
});
