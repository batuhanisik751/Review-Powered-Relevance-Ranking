import { connection } from "next/server";

// Liveness check for uptime monitors and deploy smoke tests. `connection()` makes it
// run on every request instead of being prerendered at build time.
export async function GET(): Promise<Response> {
  await connection();
  return Response.json({ status: "ok" }, { headers: { "Cache-Control": "no-store" } });
}
