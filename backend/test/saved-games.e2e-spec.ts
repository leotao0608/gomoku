/**
 * The whole backend with a real PostgreSQL (test-database.ts): games survive a restart.
 * Run only these: npm run test:e2e -- saved-games
 */
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types';
import { AiClient } from '../src/ai/ai.client';
import { AppModule } from '../src/app.module';
import type { GameView } from '../src/game/game.service';
import type { Move } from '../src/game/rules';
import { configureApp } from '../src/setup';
import { createTestDatabase, describeWithDatabase } from './test-database';
import type { TestDatabase } from './test-database';

describeWithDatabase('Saved games', () => {
  let db: TestDatabase;
  let app: INestApplication<App>;
  let answers: Move[];

  const start = async (): Promise<void> => {
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(AiClient)
      .useValue({
        chooseMove: () => {
          const move = answers.shift();
          return move
            ? Promise.resolve({ move, q: 0.5, seconds: 0.25 })
            : Promise.reject(new Error('the AI is down'));
        },
      })
      .compile();
    module.useLogger(false);
    app = configureApp(module.createNestApplication()) as INestApplication<App>;
    await app.init();
  };
  const restart = async (): Promise<void> => {
    await app.close();
    await start(); // a new backend with an empty memory, and the same database
  };

  beforeEach(async () => {
    answers = [];
    db = await createTestDatabase();
    process.env.DATABASE_URL = db.url;
    await start();
  });
  afterEach(async () => {
    delete process.env.DATABASE_URL;
    await app.close();
    await db.drop();
  });

  const view = (res: { body: unknown }): GameView => res.body as GameView;
  const create = async (humanColor: string): Promise<GameView> =>
    view(
      await request(app.getHttpServer())
        .post('/api/game/create')
        .send({ humanColor })
        .expect(201),
    );
  const move = (gameId: string, row: number, col: number) =>
    request(app.getHttpServer())
      .post('/api/game/move')
      .send({ gameId, row, col });
  const get = async (gameId: string): Promise<GameView> =>
    view(
      await request(app.getHttpServer()).get(`/api/game/${gameId}`).expect(200),
    );

  it('you can go on playing after a restart', async () => {
    answers = [
      [7, 7],
      [6, 6],
      [5, 5],
    ];
    const { gameId } = await create('white');
    const before = view(await move(gameId, 8, 8).expect(200));
    await restart();

    expect(await get(gameId)).toEqual({
      ...before,
      yourMove: null,
      aiMove: null,
    });
    const after = view(await move(gameId, 9, 9).expect(200));
    expect(after.moves).toEqual([
      [7, 7],
      [8, 8],
      [6, 6],
      [9, 9],
      [5, 5],
    ]);
  });

  it('a finished game stays finished', async () => {
    const { gameId } = await create('black');
    for (const col of [3, 4, 5, 6]) {
      answers = [[0, col * 2]];
      await move(gameId, 7, col).expect(200);
    }
    await move(gameId, 7, 7).expect(200);
    await restart();
    expect((await get(gameId)).status).toBe('black_won');
    await move(gameId, 9, 9).expect(400);
    const { rows } = await db.pool.query(
      'SELECT status, finished_at IS NOT NULL AS ended FROM games',
    );
    expect(rows).toEqual([{ status: 'black_won', ended: true }]);
  });

  it('when the AI fails, your move is not saved either', async () => {
    const { gameId } = await create('black');
    await move(gameId, 7, 7).expect(503);
    await restart();
    expect((await get(gameId)).moves).toEqual([]);
  });

  it('when the AI fails to start a game, there is no game', async () => {
    await request(app.getHttpServer())
      .post('/api/game/create')
      .send({ humanColor: 'white' })
      .expect(503);
    expect((await db.pool.query('SELECT * FROM games')).rows).toEqual([]);
  });
});
