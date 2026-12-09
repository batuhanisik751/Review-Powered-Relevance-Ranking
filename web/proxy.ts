import { NextResponse, type NextRequest } from "next/server";

import { ApiError, errorResponse } from "@/lib/api/errors";

// Runs before the API routes. A path that isn't valid URL encoding ("%ZZ") gets a JSON 400
// here; past this point Next.js would answer its own HTML page.

export function proxy(request: NextRequest): Response {
  try {
    decodeURIComponent(request.nextUrl.pathname);
  } catch {
    return errorResponse(new ApiError(400, "bad_request", "The path is not valid URL encoding."));
  }
  return NextResponse.next();
}

export const config = { matcher: "/api/v1/:path*" };
