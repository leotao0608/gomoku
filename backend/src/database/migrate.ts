import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Pool } from 'pg';

/** backend/migrations: the same place seen from src/database (tests) and dist/database (the server) */
export const MIGRATIONS_DIR = join(__dirname, '..', '..', 'migrations');

/** Any fixed number: whoever holds this lock is migrating, a second backend waits for it */
const LOCK_ID = 7_214_001;

/**
 * Bring a database up to date: run every backend/migrations/NNN_name.sql it doesn't have yet, in order.
 * The table schema_migrations remembers which files have run, so starting the backend again does nothing.
 *
 * Each file runs in a TRANSACTION together with its line in schema_migrations: either all of it happens
 * or nothing. A file with a mistake in it leaves no half-made tables; the backend stops with an error,
 * and after fixing the file you just start it again.
 *
 * Returns the names of the files that ran now.
 */
export async function migrate(
  pool: Pool,
  folder: string = MIGRATIONS_DIR,
): Promise<string[]> {
  const files = readdirSync(folder)
    .filter((name) => /^\d{3}_.+\.sql$/.test(name))
    .sort();
  const client = await pool.connect(); // one connection: the lock and BEGIN...COMMIT belong to it
  const applied: string[] = [];
  try {
    await client.query('SELECT pg_advisory_lock($1)', [LOCK_ID]);
    await client.query(
      `CREATE TABLE IF NOT EXISTS schema_migrations (
         name text PRIMARY KEY,
         applied_at timestamptz NOT NULL DEFAULT now()
       )`,
    );
    const { rows } = await client.query<{ name: string }>(
      'SELECT name FROM schema_migrations',
    );
    const done = new Set(rows.map((r) => r.name));
    for (const name of files) {
      if (done.has(name)) continue;
      try {
        await client.query('BEGIN');
        await client.query(readFileSync(join(folder, name), 'utf8'));
        await client.query('INSERT INTO schema_migrations (name) VALUES ($1)', [
          name,
        ]);
        await client.query('COMMIT');
      } catch (e) {
        await client.query('ROLLBACK');
        throw new Error(
          `migration ${name} failed: ${e instanceof Error ? e.message : String(e)}`,
          { cause: e },
        );
      }
      applied.push(name);
    }
    return applied;
  } finally {
    // the lock would also end with the connection, but this one goes back into the pool and lives on
    await client
      .query('SELECT pg_advisory_unlock($1)', [LOCK_ID])
      .catch(() => {});
    client.release();
  }
}
