import type { Pool } from "pg";

/** A transaction inside the test's own: Postgres has no nested ones, but it has savepoints. */
const INNER: Record<string, string> = {
  begin: "savepoint inner_tx",
  commit: "release savepoint inner_tx",
  rollback: "rollback to savepoint inner_tx",
};

/**
 * Runs fn with a pool-like handle on one connection, inside a transaction that is always
 * rolled back. Test files run in parallel against the same seeded database, so a row a
 * test adds for itself must never be visible to the others (place.test.ts reads the
 * sources of the very place the merged-key tests add one to). Code that takes a client of
 * its own for a transaction (denseCandidates) gets the same connection, and a savepoint.
 */
export async function rolledBack<T>(pool: Pool, fn: (db: Pool) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  const inner = (text: string, values?: unknown[]) => client.query(INNER[text] ?? text, values);
  const connect = async () => ({ query: inner, release: () => {} });
  try {
    await client.query("begin");
    return await fn({ query: client.query.bind(client), connect } as unknown as Pool);
  } finally {
    await client.query("rollback");
    client.release();
  }
}
