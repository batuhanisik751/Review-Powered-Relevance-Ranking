import { NextRequest } from "next/server";
import { describe, expect, it, vi } from "vitest";

import { NO_STORE } from "@/lib/api/cache";

import { GET as cities } from "./cities/route";
import { GET as metrics } from "./metrics/route";
import { GET as place } from "./places/[...key]/route";

// Cached endpoints take no URL parameters: each extra one would be its own CDN cache entry.
vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  connection: async () => {},
}));
vi.mock("@/lib/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/db")>()),
  getPool: () => {
    throw new Error("a refused request must not reach the database");
  },
}));

const request = (path: string) => new NextRequest(`http://localhost/api/v1/${path}`);

describe("cached GET endpoints", () => {
  it("an unknown URL parameter gives 422 before the database", async () => {
    const cases: [string, (r: NextRequest) => Promise<Response>][] = [
      ["places/osm:node/1?x=1", place],
      ["cities?x=1", cities],
      ["metrics?v=2", metrics],
    ];
    for (const [path, handler] of cases) {
      const res = await handler(request(path));
      expect(res.status, path).toBe(422);
      expect(res.headers.get("cache-control"), path).toBe(NO_STORE);
      expect((await res.json()).error.code, path).toBe("validation_failed");
    }
  });
});
