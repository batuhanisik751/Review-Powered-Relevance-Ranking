import { Pool } from "pg";

export class DbUnavailable extends Error {}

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
