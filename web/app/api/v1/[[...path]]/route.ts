import { ApiError, errorResponse } from "@/lib/api/errors";

// Any /api/v1 path no route takes: a JSON 404 in the API's error shape, not Next's HTML page.

const notFound = async (): Promise<Response> =>
  errorResponse(new ApiError(404, "not_found", "No such API endpoint. See docs/API.md."));

export const GET = notFound;
export const POST = notFound;
export const PUT = notFound;
export const PATCH = notFound;
export const DELETE = notFound;
