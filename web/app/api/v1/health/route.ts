import { connection, type NextRequest } from "next/server";

import { health } from "@/lib/api/health";
import { apiJson, errorResponse, otherMethods } from "@/lib/api/errors";
import { checkParams } from "@/lib/api/schemas";
import { getPool } from "@/lib/db";

// GET /api/v1/health        the app is up; never touches the database, so a monitor pinging
//                           it doesn't keep the free database awake (decision C.7)
// GET /api/v1/health?db=1   also checks the database and the live index version
export async function GET(request: NextRequest): Promise<Response> {
  await connection();
  try {
    const params = request.nextUrl.searchParams;
    checkParams(params, ["db"], "GET /health");
    if (params.get("db") !== "1") return apiJson({ status: "ok" });
    return apiJson(await health(getPool()));
  } catch (err) {
    return errorResponse(err);
  }
}

// Other methods: a JSON 405 (lib/api/errors.ts).
export const { POST, PUT, PATCH, DELETE, OPTIONS } = otherMethods(["GET"]);
