import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";

import { NO_STORE } from "@/lib/api/cache";
import { proxy } from "@/proxy";

import * as fallback from "./[[...path]]/route";
import * as cities from "./cities/route";
import * as feedback from "./feedback/route";
import * as health from "./health/route";
import * as metrics from "./metrics/route";
import * as places from "./places/[...key]/route";
import * as search from "./search/route";

// Next.js answers unknown paths, wrong methods and bad URL encoding with its own HTML or
// an empty body; these keep every API answer in the JSON error shape.

async function expectJsonError(res: Response, status: number, code: string, label = "") {
  expect(res.status, label).toBe(status);
  expect(res.headers.get("cache-control"), label).toBe(NO_STORE);
  expect((await res.json()).error.code, label).toBe(code);
}

describe("API fallbacks", () => {
  it("an unknown API path is a JSON 404", async () => {
    for (const method of ["GET", "POST", "PUT", "PATCH", "DELETE"] as const) {
      await expectJsonError(await fallback[method](), 404, "not_found", method);
    }
  });

  it("a method a route doesn't take is a JSON 405 that says which it does", async () => {
    const cases: [string, Record<string, unknown>, string[], string][] = [
      ["search", search, ["PUT", "PATCH", "DELETE"], "GET, HEAD, POST"],
      ["feedback", feedback, ["GET", "PUT", "PATCH", "DELETE"], "POST"],
      ["places", places, ["POST", "PUT", "PATCH", "DELETE"], "GET, HEAD"],
      ["cities", cities, ["POST", "PUT", "PATCH", "DELETE"], "GET, HEAD"],
      ["health", health, ["POST", "PUT", "PATCH", "DELETE"], "GET, HEAD"],
      ["metrics", metrics, ["POST", "PUT", "PATCH", "DELETE"], "GET, HEAD"],
    ];
    for (const [name, route, methods, allow] of cases) {
      for (const method of methods) {
        const handler = route[method] as () => Promise<Response>;
        expect(handler, `${name} ${method}`).toBeTypeOf("function");
        const res = await handler();
        expect(res.headers.get("allow"), `${name} ${method}`).toBe(allow);
        await expectJsonError(res, 405, "method_not_allowed", `${name} ${method}`);
      }
    }
  });

  it("a place path that isn't valid URL encoding is a JSON 400", async () => {
    for (const path of ["places/osm:node%ZZ", "places/%ED%A0%80", "nope%"]) {
      const res = proxy(new NextRequest(`http://localhost/api/v1/${path}`));
      await expectJsonError(res, 400, "bad_request", path);
    }
    const ok = proxy(new NextRequest("http://localhost/api/v1/places/wikivoyage:Test/Page%23Lantern%20Room"));
    expect(ok.headers.get("x-middleware-next")).toBe("1"); // passed on to the route
  });
});
