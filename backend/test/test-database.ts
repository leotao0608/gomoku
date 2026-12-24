/**
 * A clean place in a real PostgreSQL for the database tests. Which server: TEST_DATABASE_URL, or else
 * DATABASE_URL from backend/.env. The tests never touch your own tables: every test gets its own new
 * SCHEMA (a separate namespace for tables inside the database), and only that one is deleted again.
 */
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { Pool } from 'pg';

function serverUrl(): string | undefined {
  if (process.env.TEST_DATABASE_URL) return process.env.TEST_DATABASE_URL;
  if (!existsSync('.env')) return undefined;
  return parseEnv(readFileSync('.env', 'utf8')).DATABASE_URL;
}

export const TEST_SERVER = serverUrl();

/** describe(), or a skipped one if there is no database to test with */
export const describeWithDatabase = TEST_SERVER ? describe : describe.skip;

export interface TestDatabase {
  url: string; // connections with this address see only the new schema
  pool: Pool;
  drop: () => Promise<void>;
}

export async function createTestDatabase(): Promise<TestDatabase> {
  const schema = `test_${randomUUID().replaceAll('-', '')}`;
  const admin = new Pool({ connectionString: TEST_SERVER, max: 1 });
  await admin.query(`CREATE SCHEMA ${schema}`);
  const url = new URL(TEST_SERVER!);
  url.searchParams.set('options', `-c search_path=${schema}`);
  const pool = new Pool({ connectionString: url.href });
  return {
    url: url.href,
    pool,
    drop: async () => {
      await pool.end();
      await admin.query(`DROP SCHEMA ${schema} CASCADE`);
      await admin.end();
    },
  };
}
