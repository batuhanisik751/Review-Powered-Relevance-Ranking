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
  | "feedback_full"
  | "feedback_off"
  | "ratings_full"
  | "method_not_allowed";

export type ErrorStatus = 400 | 404 | 405 | 422 | 500 | 503;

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

/** The API's error for anything thrown: the same mapping the routes and the site pages use. */
export function apiErrorFor(err: unknown): ApiError {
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
export function errorResponse(err: unknown, extraHeaders: Record<string, string> = {}): Response {
  const e = apiErrorFor(err);
  if (e.status === 500 || e.code === "db_unavailable") console.error("api:", e.code, errorLogLine(err));
  const headers: Record<string, string> =
    e.code === "db_unavailable" ? { "Retry-After": String(RETRY_AFTER_S), ...extraHeaders } : extraHeaders;
  return apiJson({ error: { code: e.code, message: e.message } }, { status: e.status, headers });
}

type Handler = () => Promise<Response>;
const METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"] as const;

/**
 * Handlers for the methods a route doesn't take, so they answer a JSON 405 rather than
 * Next's empty one, and an OPTIONS that lists only the methods it does take (Next's own
 * would list these handlers too). Spread into a route: `export const { PUT, ... } = ...`.
 */
export function otherMethods(takes: ("GET" | "POST")[]): Record<string, Handler> {
  const allow = [...(takes.includes("GET") ? ["GET", "HEAD"] : []), ...takes.filter((m) => m !== "GET")].join(", ");
  const refuse: Handler = async () =>
    errorResponse(new ApiError(405, "method_not_allowed", `This endpoint takes ${allow}.`), { Allow: allow });
  const handlers: Record<string, Handler> = {
    OPTIONS: async () => new Response(null, { status: 204, headers: { Allow: allow } }),
  };
  for (const method of METHODS) if (!(takes as string[]).includes(method)) handlers[method] = refuse;
  return handlers;
}
