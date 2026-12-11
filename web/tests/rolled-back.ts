import type { Pool } from "pg";

/**
 * Runs fn with a pool-like handle on one connection, inside a transaction that is always
 * rolled back. Test files run in parallel against the same seeded database, so a row a
 * test adds for itself must never be visible to the others (place.test.ts reads the
 * sources of the very place the merged-key tests add one to).
 */
export async function rolledBack<T>(pool: Pool, fn: (db: Pool) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("begin");
    return await fn({ query: client.query.bind(client) } as unknown as Pool);
  } finally {
    await client.query("rollback");
    client.release();
  }
}
