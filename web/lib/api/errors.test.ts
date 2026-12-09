import net from "node:net";

import { Pool } from "pg";
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

import { DbUnavailable, isUnavailable } from "@/lib/db";
import { IndexNotReady, SearchInputError } from "@/lib/search/errors";

import { CDN_DAY, NO_STORE } from "./cache";
import { ApiError, apiJson, errorResponse } from "./errors";

afterEach(() => {
  vi.restoreAllMocks();
});

const zodError = z.object({ limit: z.number().max(50) }).safeParse({ limit: 500 }).error;

describe("errorResponse", () => {
  it("every error has the shared shape", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const cases: [unknown, number, string][] = [
      [new ApiError(400, "bad_request", "the body is not JSON"), 400, "bad_request"],
      [new ApiError(404, "not_found", "no such place"), 404, "not_found"],
      [zodError, 422, "validation_failed"],
      [new SearchInputError("lat and lon go together"), 422, "validation_failed"],
      [new IndexNotReady("no live index version yet"), 503, "index_not_ready"],
      [new DbUnavailable("DATABASE_URL is not set"), 503, "db_unavailable"],
      [new Error("boom"), 500, "internal"],
      ["not even an error", 500, "internal"],
    ];
    for (const [err, status, code] of cases) {
      const res = errorResponse(err);
      expect(res.status, code).toBe(status);
      expect(res.headers.get("cache-control"), code).toBe(NO_STORE);
      const body = await res.json();
      expect(Object.keys(body)).toEqual(["error"]);
      expect(Object.keys(body.error).sort()).toEqual(["code", "message"]);
      expect(body.error.code).toBe(code);
      expect(body.error.message.length, code).toBeGreaterThan(0);
      expect(res.headers.get("retry-after"), code).toBe(code === "db_unavailable" ? "30" : null);
    }
  });

  it("a validation message names the field", async () => {
    const body = await errorResponse(zodError).json();
    expect(body.error.message).toMatch(/^limit: /);
  });

  it("an internal error hides its message and logs it", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const body = await errorResponse(new Error("boom at line 3")).json();
    expect(body.error.message).not.toContain("boom");
    expect(log.mock.calls.flat().join(" ")).toContain("boom at line 3");
  });

  it("a database error is logged by its code, never its message", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const err = Object.assign(new Error('invalid input syntax for type double precision: "42.3601"'), {
      code: "22P02",
    });
    expect(errorResponse(err).status).toBe(500);
    const logged = log.mock.calls.flat().join(" ");
    expect(logged).toContain("22P02");
    expect(logged).not.toContain("42.3601");
  });
});

describe("apiJson", () => {
  it("is not cached unless asked", async () => {
    const res = apiJson({ ok: true });
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe(NO_STORE);
    expect(await res.json()).toEqual({ ok: true });
    expect(apiJson({}, { cache: CDN_DAY }).headers.get("cache-control")).toBe(CDN_DAY);
  });
});

/** A local TCP server that does `onSocket` to each connection; closed after the test. */
async function server(onSocket: (s: net.Socket) => void): Promise<{ url: string; close: () => void }> {
  const sockets: net.Socket[] = [];
  const srv = net.createServer((s) => {
    sockets.push(s);
    onSocket(s);
  });
  await new Promise<void>((resolve) => srv.listen(0, "127.0.0.1", resolve));
  const { port } = srv.address() as net.AddressInfo;
  return {
    url: `postgresql://x@127.0.0.1:${port}/x`,
    close: () => {
      sockets.forEach((s) => s.destroy());
      srv.close();
    },
  };
}

async function connectError(connectionString: string): Promise<unknown> {
  const pool = new Pool({ connectionString, connectionTimeoutMillis: 300 });
  pool.on("error", () => {});
  try {
    await pool.query("select 1");
  } catch (err) {
    return err;
  } finally {
    await pool.end();
  }
  throw new Error("the query was expected to fail");
}

describe("isUnavailable", () => {
  it("is true for a refused connection", async () => {
    expect(isUnavailable(await connectError("postgresql://x@127.0.0.1:1/x"))).toBe(true);
    expect(isUnavailable(await connectError("postgresql://x@localhost:1/x"))).toBe(true);
  });

  it("is true for a server that never answers", async () => {
    const silent = await server(() => {});
    try {
      expect(isUnavailable(await connectError(silent.url))).toBe(true);
    } finally {
      silent.close();
    }
  });

  it("is true for a connection dropped during the handshake", async () => {
    const rude = await server((s) => s.destroy());
    try {
      expect(isUnavailable(await connectError(rude.url))).toBe(true);
    } finally {
      rude.close();
    }
  });

  it("is true for the connection and shutdown SQLSTATEs only", () => {
    const withCode = (code: string) => Object.assign(new Error("x"), { code });
    for (const code of ["08000", "08006", "08P01", "53300", "57P01", "57P02", "57P03", "57014"]) {
      expect(isUnavailable(withCode(code)), code).toBe(true);
    }
    for (const code of ["42P01", "22P02", "23505", "XX000"]) {
      expect(isUnavailable(withCode(code)), code).toBe(false);
    }
    expect(isUnavailable(new DbUnavailable("x"))).toBe(true);
    expect(isUnavailable(new Error("boom"))).toBe(false);
    expect(isUnavailable("ECONNREFUSED")).toBe(false);
  });
});
