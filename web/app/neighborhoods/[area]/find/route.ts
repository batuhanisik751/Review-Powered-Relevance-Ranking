import type { NextRequest } from "next/server";

import { areaQuery } from "@/lib/site/area-search";
import { searchPath } from "@/lib/site/search-path";

// Where a neighborhood's search box leads (decision F.32): on to the plain search with the
// neighborhood in the words, which searches nothing itself. A redirect of its own, since the
// results page has begun its answer by the time it could send one, and a visitor without
// JavaScript would be left on an empty page. Not named "search": the build packs the search model
// into every route with that in its path (next.config.ts).
export async function GET(request: NextRequest, { params }: RouteContext<"/neighborhoods/[area]/find">): Promise<Response> {
  const { area } = await params;
  const q = areaQuery(request.nextUrl.searchParams.get("q") ?? "", area);
  return new Response(null, { status: 307, headers: { location: searchPath({ q }) } });
}
