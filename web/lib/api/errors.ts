import { ZodError } from "zod";

import { errorLogLine, isUnavailable } from "@/lib/db";
import { IndexNotReady, SearchInputError } from "@/lib/search/errors";

import { NO_STORE } from "./cache";

// One error shape for the whole API (docs/API.md): {"error": {"code", "message"}}.
// A 429 comes from Vercel's firewall with its own body, so the app never sends one.

export type ErrorCode =
  | "bad_request"
  | "validation_failed"
  | "location_in_url"
  | "not_found"
  | "unknown_place"
  | "internal"
  | "db_unavailable"
  | "index_not_ready"
  | "feedback_full";

export type ErrorStatus = 400 | 404 | 422 | 500 | 503;

export class ApiError extends Error {
  constructor(
    readonly status: ErrorStatus,
    readonly code: ErrorCode,
    message: string,
  ) {
    super(message);
  }
}

export const RETRY_AFTER_S = 30;

type JsonInit = { status?: number; cache?: string; headers?: Record<string, string> };

export function apiJson(body: unknown, init: JsonInit = {}): Response {
  return Response.json(body, {
    status: init.status ?? 200,
    headers: { "Cache-Control": init.cache ?? NO_STORE, ...init.headers },
  });
}

function toApiError(err: unknown): ApiError {
  if (err instanceof ApiError) return err;
  if (err instanceof ZodError) {
    const issue = err.issues[0];
    const where = issue.path.length ? `${issue.path.join(".")}: ` : "";
    return new ApiError(422, "validation_failed", where + issue.message);
  }
  if (err instanceof SearchInputError) return new ApiError(422, "validation_failed", err.message);
  if (err instanceof IndexNotReady) {
    return new ApiError(503, "index_not_ready", "The search index is being built. Try again shortly.");
  }
  if (isUnavailable(err)) {
    return new ApiError(503, "db_unavailable", "Search is resting. Try again in a moment.");
  }
  return new ApiError(500, "internal", "Something went wrong.");
}

/** The response for anything a route throws. Never logs the request. */
export function errorResponse(err: unknown): Response {
  const e = toApiError(err);
  if (e.status === 500 || e.code === "db_unavailable") console.error("api:", e.code, errorLogLine(err));
  const headers: Record<string, string> =
    e.code === "db_unavailable" ? { "Retry-After": String(RETRY_AFTER_S) } : {};
  return apiJson({ error: { code: e.code, message: e.message } }, { status: e.status, headers });
}
