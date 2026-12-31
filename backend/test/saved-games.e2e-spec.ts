/**
 * The whole backend with a real PostgreSQL (test-database.ts): games survive a restart.
 * Run only these: npm run test:e2e -- saved-games
 */
import { randomUUID } from 'node:crypto';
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
        suggest: () =>
          Promise.resolve([
            { move: [7, 3], q: 0.5 },
            { move: [9, 9], q: 0 },
          ]),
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

  it('the replay has every stone and what the AI thought', async () => {
    answers = [
      [7, 7],
      [6, 6],
    ];
    const { gameId } = await create('white');
    await move(gameId, 8, 8).expect(200);
    const path = `/api/game/${gameId}/replay`;
    const res = await request(app.getHttpServer()).get(path).expect(200);
    expect(res.body).toEqual({
      gameId,
      humanColor: 'white',
      opponent: 'medium',
      status: 'playing',
      stones: [
        { move: [7, 7], q: 0.5, thinkMs: 250 },
        { move: [8, 8], q: null, thinkMs: null },
        { move: [6, 6], q: 0.5, thinkMs: 250 },
      ],
    });
  });

  it('the AI comments on your moves, but only when the game is over', async () => {
    const { gameId } = await create('black');
    const analysis = (moveNo: string) =>
      request(app.getHttpServer()).get(
        `/api/game/${gameId}/analysis/${moveNo}`,
      );
    for (const col of [3, 4, 5, 6]) {
      answers = [[0, col * 2]];
      await move(gameId, 7, col).expect(200);
    }
    await analysis('1').expect(400);
    await move(gameId, 7, 7).expect(200); // you win

    const res = await analysis('1').expect(200);
    expect(res.body).toEqual({
      moveNo: 1,
      suggestions: [
        { move: [7, 3], rate: 0.75 },
        { move: [9, 9], rate: 0.5 },
      ],
      playedRate: 0.75,
      verdict: 'best',
    });
    await analysis('2').expect(400); // the AI's move
    await analysis('one').expect(400);
  });

  it('explore mode: the AI answers moves you try in a finished game, and nothing is saved', async () => {
    const { gameId } = await create('black');
    const tryMove = (body: object, path = 'try') =>
      request(app.getHttpServer())
        .post(`/api/game/${path}`)
        .send({ gameId, ...body });
    for (const col of [3, 4, 5, 6]) {
      answers = [[0, col * 2]];
      await move(gameId, 7, col).expect(200);
    }
    await tryMove({ step: 2, moves: [[8, 8]] }).expect(400); // still playing
    await move(gameId, 7, 7).expect(200); // you win
    const before = await get(gameId);

    answers = [[5, 5]];
    const res = await tryMove({ step: 2, moves: [[8, 8]] }).expect(200);
    expect(res.body).toEqual({
      status: 'playing',
      aiMove: [5, 5],
      winRate: 0.25,
    });
    const both = [
      [8, 8],
      [5, 5],
    ];
    const hint = await tryMove({ step: 0, moves: both }, 'try/hint');
    expect([hint.status, hint.body]).toMatchObject([200, { moveNo: 3 }]);

    for (const wrong of [
      { step: 1, moves: [[8, 8]] }, // the AI's turn
      { step: 2, moves: [] },
      { step: 2, moves: [[8, 15]] },
      { step: 2, moves: [[8, 8, 8]] },
      { step: 2, moves: [8, 8] },
      { step: 2, moves: 'H8' },
      { step: -1, moves: [[8, 8]] },
      { moves: [[8, 8]] },
    ])
      await tryMove(wrong).expect(400);
    await tryMove({ gameId: randomUUID(), step: 2, moves: [[8, 8]] }).expect(
      404,
    );
    expect(await get(gameId)).toEqual(before);
  });

  it('undo: the stones are gone after a restart too, and you can play there again', async () => {
    answers = [
      [6, 6],
      [6, 8],
      [5, 5],
    ];
    const { gameId } = await create('black');
    const undo = (body: object) =>
      request(app.getHttpServer()).post('/api/game/undo').send(body);
    await move(gameId, 7, 7).expect(200);
    await move(gameId, 8, 8).expect(200);
    const back = view(await undo({ gameId }).expect(200));
    expect(back.moves).toEqual([
      [7, 7],
      [6, 6],
    ]);
    await restart();
    expect(await get(gameId)).toEqual(back);
    const again = view(await move(gameId, 8, 8).expect(200));
    expect(again.moves).toEqual([...back.moves, [8, 8], [5, 5]]);

    await undo({}).expect(400);
    await undo({ gameId: '00000000-0000-4000-8000-000000000000' }).expect(404);
  });

  it('exit: an unfinished game is deleted, a finished one is not', async () => {
    const exit = (body: object) =>
      request(app.getHttpServer()).post('/api/game/exit').send(body);
    answers = [[6, 6]];
    const { gameId } = await create('black');
    await move(gameId, 7, 7).expect(200);
    const { gameId: finished } = await create('black');
    for (const col of [3, 4, 5, 6, 7]) {
      answers = [[0, col * 2]];
      await move(finished, 9, col).expect(200);
    }

    await exit({ gameId }).expect(204);
    await exit({ gameId: finished }).expect(400);
    await exit({ gameId }).expect(404); // already gone
    await exit({}).expect(400);
    await restart();
    await request(app.getHttpServer()).get(`/api/game/${gameId}`).expect(404);
    expect((await get(finished)).status).toBe('black_won');
  });

  it('"My games": each browser sees its own games, the newest first', async () => {
    const createAs = async (player: string, humanColor: string) =>
      view(
        await request(app.getHttpServer())
          .post('/api/game/create')
          .set('X-Player-Id', player)
          .send({ humanColor })
          .expect(201),
      ).gameId;
    const mine = (player: string) =>
      request(app.getHttpServer())
        .get('/api/game/mine')
        .set('X-Player-Id', player);
    const [me, someoneElse] = [randomUUID(), randomUUID()];

    const first = await createAs(me, 'black');
    await createAs(someoneElse, 'black');
    await create('black'); // without an id: in nobody's list
    answers = [[7, 7]];
    const second = await createAs(me, 'white');
    for (const col of [3, 4, 5, 6, 7]) {
      answers = [[0, col * 2]];
      await move(first, 9, col).expect(200);
    }
    await restart();

    const game = {
      opponent: 'medium',
      createdAt: expect.any(String) as string,
    };
    const res = await mine(me).expect(200);
    expect(res.body).toEqual([
      { ...game, gameId: second, humanColor: 'white', status: 'playing' },
      { ...game, gameId: first, humanColor: 'black', status: 'black_won' },
    ]);
    expect((await mine(someoneElse).expect(200)).body).toHaveLength(1);
    expect((await mine(randomUUID()).expect(200)).body).toEqual([]);
  });

  it('hints while you play, but not after the game', async () => {
    const { gameId } = await create('black');
    const hint = (body: object) =>
      request(app.getHttpServer()).post('/api/game/hint').send(body);
    const res = await hint({ gameId }).expect(200);
    expect(res.body).toEqual({
      moveNo: 1,
      suggestions: [
        { move: [7, 3], rate: 0.75 },
        { move: [9, 9], rate: 0.5 },
      ],
    });
    expect((await get(gameId)).moves).toEqual([]); // a hint plays nothing
    await hint({}).expect(400);
    await hint({ gameId: '00000000-0000-4000-8000-000000000000' }).expect(404);

    for (const col of [3, 4, 5, 6, 7]) {
      answers = [[0, col * 2]];
      await move(gameId, 7, col).expect(200);
    }
    await hint({ gameId }).expect(400);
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
