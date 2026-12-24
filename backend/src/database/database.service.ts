import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { Pool } from 'pg';
import type { PoolClient, QueryResultRow } from 'pg';
import { migrate } from './migrate';

/**
 * The connection to PostgreSQL. Setting (environment variable, on the laptop in backend/.env):
 *   DATABASE_URL   postgres://user:password@host:port/database
 * Without it the backend still runs, but without a database.
 *
 * A POOL keeps a few connections open and lends them out: opening one takes longer than most queries.
 * When the backend starts, it first applies the missing migrations (migrate.ts).
 */
@Injectable()
export class DatabaseService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(DatabaseService.name);
  private pool: Pool | null = null;

  /** Is a database configured? */
  get enabled(): boolean {
    return this.pool !== null;
  }

  async onModuleInit(): Promise<void> {
    const connectionString = process.env.DATABASE_URL;
    if (!connectionString) {
      this.logger.warn('DATABASE_URL is not set: running without a database');
      return;
    }
    const pool = new Pool({
      connectionString,
      max: 10,
      connectionTimeoutMillis: 5000,
    });
    // an idle connection broke (PostgreSQL restarted): the pool opens a new one when it's needed.
    // Without this handler Node would stop the whole backend.
    pool.on('error', (e) =>
      this.logger.error(`lost a database connection: ${e.message}`),
    );
    try {
      const applied = await migrate(pool);
      this.logger.log(
        applied.length > 0
          ? `database ready, applied ${applied.join(', ')}`
          : 'database ready, no new migrations',
      );
    } catch (e) {
      await pool.end();
      throw new Error(explain(e), { cause: e });
    }
    this.pool = pool;
  }

  async onModuleDestroy(): Promise<void> {
    await this.pool?.end();
    this.pool = null;
  }

  /**
   * Run one query and get its rows. Values go into `params`, NEVER into the SQL text:
   *     query('SELECT * FROM games WHERE id = $1', [id])
   * The database then treats them purely as data, so nobody can smuggle SQL in ("SQL injection").
   */
  async query<Row extends QueryResultRow>(
    sql: string,
    params: unknown[] = [],
  ): Promise<Row[]> {
    return (await this.connected().query<Row>(sql, params)).rows;
  }

  /** Several queries that belong together: all of them happen, or (if one fails) none. */
  async transaction<T>(work: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.connected().connect();
    try {
      await client.query('BEGIN');
      const result = await work(client);
      await client.query('COMMIT');
      return result;
    } catch (e) {
      await client.query('ROLLBACK').catch(() => {}); // the connection itself may be broken
      throw e;
    } finally {
      client.release();
    }
  }

  private connected(): Pool {
    if (!this.pool) throw new Error('no database: DATABASE_URL is not set');
    return this.pool;
  }
}

/** What to do about the usual connection problems. Never prints DATABASE_URL: it holds the password. */
function explain(e: unknown): string {
  const code = (e as { code?: unknown } | null)?.code;
  const hints: Record<string, string> = {
    ECONNREFUSED: 'PostgreSQL is not running there',
    ENOTFOUND: 'there is no computer with this host name',
    '28P01': 'wrong user name or password',
    '3D000': 'this database does not exist',
  };
  const hint = typeof code === 'string' ? hints[code] : undefined;
  if (hint) return `Can't open the database in DATABASE_URL: ${hint}`;
  return `Can't open the database: ${e instanceof Error ? e.message : String(e)}`;
}
