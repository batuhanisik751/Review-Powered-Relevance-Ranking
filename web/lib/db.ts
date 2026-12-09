import { Pool } from "pg";

export class DbUnavailable extends Error {}

// Node's codes for a host that can't be reached.
const NETWORK_CODES = new Set([
  "ECONNREFUSED",
  "ECONNRESET",
  "ENOTFOUND",
  "ETIMEDOUT",
  "EAI_AGAIN",
  "EHOSTUNREACH",
  "ENETUNREACH",
]);
// SQLSTATEs that mean "the database can't serve this now", from the PostgreSQL 16 docs,
// Appendix A "PostgreSQL Error Codes" (read 2026-12-09): class 08 connection_exception,
// 53300 too_many_connections, 57P01 admin_shutdown, 57P02 crash_shutdown,
// 57P03 cannot_connect_now, and 57014 query_canceled (what statement_timeout raises).
const UNAVAILABLE_SQLSTATES = new Set(["53300", "57P01", "57P02", "57P03", "57014"]);

/**
 * What gets logged for an error. A database error is logged by its SQLSTATE only: its
 * message can quote a value from the request.
 */
export function errorLogLine(err: unknown): string {
  if (!(err instanceof Error)) return typeof err;
  const code = (err as { code?: unknown }).code;
  if (typeof code === "string" && /^[0-9A-Z]{5}$/.test(code)) return `database error ${code}`;
  return `${err.name}: ${err.message}`;
}

/** The error means the database is unreachable or too busy (the API answers 503). */
export function isUnavailable(err: unknown): boolean {
  if (err instanceof DbUnavailable) return true;
  if (err instanceof AggregateError && err.errors.some(isUnavailable)) return true;
  if (!(err instanceof Error)) return false;
  const code = (err as { code?: unknown }).code;
  if (typeof code === "string") {
    if (NETWORK_CODES.has(code)) return true;
    if (/^[0-9A-Z]{5}$/.test(code)) return code.startsWith("08") || UNAVAILABLE_SQLSTATES.has(code);
  }
  // pg's connect timeout and a connection closed mid-handshake carry no code.
  return /timeout exceeded when trying to connect|Connection terminated/i.test(err.message);
}

export function createPool(connectionString: string): Pool {
  const pool = new Pool({
    connectionString,
    max: 3,
    statement_timeout: 3000,
    connectionTimeoutMillis: 5000,
  });
  // An idle client that loses its connection must not crash the server: the pool drops
  // it and the next query opens a new one. The message never holds the connection string.
  pool.on("error", (err) => console.error("database client error:", err.message));
  return pool;
}

let shared: Pool | null = null;

/** One pool per server process, from DATABASE_URL. */
export function getPool(): Pool {
  if (!shared) {
    const url = process.env.DATABASE_URL;
    if (!url) throw new DbUnavailable("DATABASE_URL is not set");
    shared = createPool(url);
  }
  return shared;
}

export type LiveVersion = {
  id: number;
  dataAsOf: Record<string, string>; // newest record date per source
  embedModel: string;
};

/**
 * A live, building or experiment version by id (eval mode only: the refresh gate
 * compares a building version with the live one; Phase 5 compares models through
 * experiment versions).
 */
export async function versionInfo(db: Pool, id: number): Promise<LiveVersion | null> {
  const { rows } = await db.query(
    "select id, sources -> 'data_as_of' as data_as_of, embed_model " +
      "from index_version where id = $1 and status in ('live', 'building', 'experiment')",
    [id],
  );
  if (rows.length === 0) return null;
  const row = rows[0];
  return { id: Number(row.id), dataAsOf: row.data_as_of ?? {}, embedModel: row.embed_model };
}

export async function liveVersion(db: Pool): Promise<LiveVersion | null> {
  const { rows } = await db.query(
    "select id, sources -> 'data_as_of' as data_as_of, embed_model " +
      "from index_version where status = 'live'",
  );
  if (rows.length === 0) return null;
  const row = rows[0];
  return { id: Number(row.id), dataAsOf: row.data_as_of ?? {}, embedModel: row.embed_model };
}
