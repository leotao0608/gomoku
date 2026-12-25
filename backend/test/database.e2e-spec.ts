/**
 * Tests with a real PostgreSQL (test-database.ts): the migrations, the rules of the tables, and
 * DatabaseService. Skipped if there is no database. Run: npm run test:e2e
 */
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Logger } from '@nestjs/common';
import { Pool } from 'pg';
import { DatabaseService } from '../src/database/database.service';
import { migrate } from '../src/database/migrate';
import { createTestDatabase, describeWithDatabase } from './test-database';
import type { TestDatabase } from './test-database';

describeWithDatabase('Database', () => {
  let db: TestDatabase;

  beforeEach(async () => {
    Logger.overrideLogger(false);
    db = await createTestDatabase();
  });
  afterEach(async () => {
    delete process.env.DATABASE_URL;
    await db.drop();
  });

  const tables = async (): Promise<string[]> => {
    const { rows } = await db.pool.query<{ name: string }>(
      `SELECT table_name AS name FROM information_schema.tables
       WHERE table_schema = current_schema() ORDER BY table_name`,
    );
    return rows.map((r) => r.name);
  };

  describe('migrate', () => {
    let folder: string;
    beforeEach(() => (folder = mkdtempSync(join(tmpdir(), 'migrations-'))));
    afterEach(() => rmSync(folder, { recursive: true }));
    const file = (name: string, sql: string) =>
      writeFileSync(join(folder, name), sql);

    it('creates our tables in an empty database, and does nothing the second time', async () => {
      const first = await migrate(db.pool);
      expect(first.slice(0, 2)).toEqual([
        '001_create_games.sql',
        '002_create_moves.sql',
      ]);
      expect(await tables()).toEqual(
        expect.arrayContaining(['games', 'moves', 'schema_migrations']),
      );
      expect(await migrate(db.pool)).toEqual([]);
    });

    it('leaves nothing behind when a file has a mistake, and goes on after it is fixed', async () => {
      file('001_a.sql', 'CREATE TABLE a (id integer);');
      file('002_b.sql', 'CREATE TABLE b (id integer); CREATE TABLE c (oops;');
      await expect(migrate(db.pool, folder)).rejects.toThrow(/002_b\.sql/);
      expect(await tables()).toEqual(['a', 'schema_migrations']); // no b

      file('002_b.sql', 'CREATE TABLE b (id integer);');
      expect(await migrate(db.pool, folder)).toEqual(['002_b.sql']);
      expect(await tables()).toEqual(['a', 'b', 'schema_migrations']);
    });

    it('runs every file once when two backends start at the same time', async () => {
      const other = new Pool({ connectionString: db.url });
      const applied = await Promise.all([migrate(db.pool), migrate(other)]);
      await other.end();
      expect(applied.map((names) => names.length).sort()[0]).toBe(0);
      expect(applied.flat().length).toBeGreaterThanOrEqual(2);
    });
  });

  describe('the rules of the tables', () => {
    let id: string;
    beforeEach(async () => {
      await migrate(db.pool);
      id = await newGame();
    });
    const newGame = async (): Promise<string> => {
      const gameId = randomUUID();
      await db.pool.query(
        `INSERT INTO games (id, human_color, opponent) VALUES ($1, 'black', 'medium')`,
        [gameId],
      );
      return gameId;
    };
    const stone = (gameId: string, no: number, row: number, col: number) =>
      db.pool.query(
        'INSERT INTO moves (game_id, move_no, row_no, col_no) VALUES ($1, $2, $3, $4)',
        [gameId, no, row, col],
      );

    it('a new game is being played and has a start time', async () => {
      const { rows } = await db.pool.query('SELECT * FROM games');
      expect(rows).toEqual([
        {
          id,
          human_color: 'black',
          opponent: 'medium',
          status: 'playing',
          ai_model: null,
          created_at: expect.any(Date) as Date,
          finished_at: null,
          player_id: null,
          user_id: null,
        },
      ]);
    });

    it('refuses two stones on one point or with one number, but only within a game', async () => {
      await stone(id, 1, 7, 7);
      await expect(stone(id, 2, 7, 7)).rejects.toThrow(/moves_game_id_row_no/);
      await expect(stone(id, 1, 7, 8)).rejects.toThrow(/moves_pkey/);
      await stone(await newGame(), 1, 7, 7); // another game may play there
    });

    it('refuses points off the board, unknown games and unknown words', async () => {
      await expect(stone(id, 1, 15, 0)).rejects.toThrow(/row_no_check/);
      await expect(stone(id, 1, 0, -1)).rejects.toThrow(/col_no_check/);
      await expect(stone(randomUUID(), 1, 7, 7)).rejects.toThrow(/fkey/);
      await expect(
        db.pool.query(`UPDATE games SET status = 'won'`),
      ).rejects.toThrow(/status_check/);
    });

    it('deletes the stones together with their game', async () => {
      const other = await newGame();
      await stone(id, 1, 7, 7);
      await stone(other, 1, 7, 7);
      await db.pool.query('DELETE FROM games WHERE id = $1', [id]);
      const { rows } = await db.pool.query('SELECT game_id FROM moves');
      expect(rows).toEqual([{ game_id: other }]);
    });
  });

  describe('DatabaseService', () => {
    let service: DatabaseService;
    beforeEach(() => (service = new DatabaseService()));
    afterEach(() => service.onModuleDestroy());

    it('applies the migrations when the backend starts, then answers queries', async () => {
      process.env.DATABASE_URL = db.url;
      await service.onModuleInit();
      expect(service.enabled).toBe(true);
      expect(await service.query('SELECT $1::int + 1 AS n', [41])).toEqual([
        { n: 42 },
      ]);
      expect(await tables()).toContain('games');
    });

    it('a transaction that fails in the middle changes nothing', async () => {
      process.env.DATABASE_URL = db.url;
      await service.onModuleInit();
      const insert = `INSERT INTO games (id, human_color, opponent) VALUES ($1, 'white', 'easy')`;
      const work = service.transaction(async (client) => {
        await client.query(insert, [randomUUID()]);
        throw new Error('something went wrong');
      });
      await expect(work).rejects.toThrow('something went wrong');
      expect(await service.query('SELECT * FROM games')).toEqual([]);

      await service.transaction((client) =>
        client.query(insert, [randomUUID()]),
      );
      expect(await service.query('SELECT * FROM games')).toHaveLength(1);
    });

    it('says what is wrong with the address, without printing the password', async () => {
      const url = new URL(db.url);
      url.port = '1'; // nothing listens there
      url.password = 'secret123';
      process.env.DATABASE_URL = url.href;
      const start = service.onModuleInit();
      await expect(start).rejects.toThrow(/PostgreSQL is not running/);
      await expect(start).rejects.not.toThrow(/secret123/);
      expect(service.enabled).toBe(false);
    });
  });
});

describe('DatabaseService without DATABASE_URL', () => {
  it('lets the backend run, and says so clearly if a query is tried', async () => {
    Logger.overrideLogger(false);
    delete process.env.DATABASE_URL;
    const service = new DatabaseService();
    await service.onModuleInit();
    expect(service.enabled).toBe(false);
    await expect(service.query('SELECT 1')).rejects.toThrow(/DATABASE_URL/);
  });
});
