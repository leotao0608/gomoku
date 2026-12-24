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

  describe('saveTurn', () => {
    let id: string;
    beforeEach(async () => {
      id = await newGame();
    });
    const newGame = async (): Promise<string> => {
      const gameId = randomUUID();
      await service.query(
        `INSERT INTO games (id, human_color, opponent) VALUES ($1, 'black', 'medium')`,
        [gameId],
      );
      return gameId;
    };

    it('saves your stone and the answer of the AI', async () => {
      await games.saveTurn(
        id,
        [
          { moveNo: 1, move: [7, 8] },
          { moveNo: 2, move: [6, 9], q: 0.25, thinkMs: 1200 },
        ],
        'playing',
      );
      const stone = { game_id: id, q: null, think_ms: null };
      expect(
        await service.query('SELECT * FROM moves ORDER BY move_no'),
      ).toEqual([
        { ...stone, move_no: 1, row_no: 7, col_no: 8 },
        {
          ...stone,
          move_no: 2,
          row_no: 6,
          col_no: 9,
          q: 0.25,
          think_ms: 1200,
        },
      ]);
      expect(
        await service.query('SELECT status, finished_at FROM games'),
      ).toEqual([{ status: 'playing', finished_at: null }]);
    });

    it('saves nothing if the second stone is refused', async () => {
      const turn = games.saveTurn(
        id,
        [
          { moveNo: 1, move: [7, 7] },
          { moveNo: 2, move: [7, 7] }, // the same point
        ],
        'playing',
      );
      await expect(turn).rejects.toThrow(/moves_game_id_row_no/);
      expect(await service.query('SELECT * FROM moves')).toEqual([]);
    });

    it('stores the result when the game is over, and only for this game', async () => {
      const other = await newGame();
      await games.saveTurn(id, [{ moveNo: 1, move: [7, 7] }], 'black_won');
      const find = 'SELECT status, finished_at FROM games WHERE id = $1';
      expect(await service.query(find, [id])).toEqual([
        { status: 'black_won', finished_at: expect.any(Date) as Date },
      ]);
      expect(await service.query(find, [other])).toEqual([
        { status: 'playing', finished_at: null },
      ]);
    });
  });
});
