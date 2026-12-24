/**
 * Tests for the SQL in src/game/game.repository.ts, with a real PostgreSQL (test-database.ts).
 * Run only these: npm run test:e2e -- repository
 */
import { randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { DatabaseService } from '../src/database/database.service';
import { GameRepository } from '../src/game/game.repository';
import type { Color } from '../src/game/rules';
import { createTestDatabase, describeWithDatabase } from './test-database';
import type { TestDatabase } from './test-database';

describeWithDatabase('GameRepository', () => {
  let db: TestDatabase;
  let service: DatabaseService;
  let games: GameRepository;

  beforeEach(async () => {
    Logger.overrideLogger(false);
    db = await createTestDatabase();
    process.env.DATABASE_URL = db.url;
    service = new DatabaseService();
    await service.onModuleInit(); // creates the tables
    games = new GameRepository(service);
  });
  afterEach(async () => {
    delete process.env.DATABASE_URL;
    await service.onModuleDestroy();
    await db.drop();
  });

  describe('insertGame', () => {
    it('saves the game; the database fills in the rest', async () => {
      const id = randomUUID();
      await games.insertGame({ id, humanColor: 'white', opponent: 'hard' });
      expect(await service.query('SELECT * FROM games')).toEqual([
        {
          id,
          human_color: 'white',
          opponent: 'hard',
          status: 'playing',
          ai_model: null,
          created_at: expect.any(Date) as Date,
          finished_at: null,
        },
      ]);
    });

    it('treats SQL inside a value as plain text (no SQL injection)', async () => {
      const evil = `black', 'easy'); DROP TABLE moves; --` as Color;
      await expect(
        games.insertGame({
          id: randomUUID(),
          humanColor: evil,
          opponent: 'easy',
        }),
      ).rejects.toThrow(/human_color_check/);
      expect(await service.query('SELECT * FROM moves')).toEqual([]); // still there
    });
  });
});
