/**
 * HTTP tests: real requests to the whole app (controller, ValidationPipe, error format), with a fake AI.
 * Run: npm run test:e2e
 */
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types';
import { AiClient } from '../src/ai/ai.client';
import { AppModule } from '../src/app.module';
import type { Move } from '../src/game/rules';
import type { GameView } from '../src/game/game.service';
import type { AiMove } from '../src/opponents/opponent';

/** supertest doesn't know what the body is (type any): say so once, here. */
const view = (res: { body: unknown }): GameView => res.body as GameView;
import { configureApp } from '../src/setup';
import { CREATE_PER_MINUTE, OTHER_PER_MINUTE } from '../src/rate-limit';

class FakeAi {
  answers: (Move | Error)[] = [];
  chooseMove(): Promise<AiMove> {
    const next = this.answers.shift() ?? new Error('no answer queued');
    return next instanceof Error
      ? Promise.reject(next)
      : Promise.resolve({ move: next, seconds: 0.01 });
  }
}

describe('Game API (HTTP)', () => {
  let app: INestApplication<App>;
  let ai: FakeAi;

  beforeEach(async () => {
    ai = new FakeAi();
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(AiClient)
      .useValue(ai)
      .compile();
    app = module.createNestApplication();
    configureApp(app); // the same settings as the real server (main.ts)
    await app.init();
  });

  afterEach(() => app.close());

  const create = (body: object) =>
    request(app.getHttpServer()).post('/api/game/create').send(body);
  const move = (body: object) =>
    request(app.getHttpServer()).post('/api/game/move').send(body);

  it('GET /api/health -> 200 {ok: true} (Docker asks this)', async () => {
    const res = await request(app.getHttpServer())
      .get('/api/health')
      .expect(200);
    expect((res.body as { ok: boolean }).ok).toBe(true);
  });

  it('create -> 201 with an empty 15x15 board', async () => {
    const res = await create({ humanColor: 'black' }).expect(201);
    expect(res.body).toMatchObject({
      status: 'playing',
      toMove: 'black',
      opponent: 'medium',
      moves: [],
    });
    expect(view(res).board).toHaveLength(15);
    expect(view(res).gameId).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('a whole exchange: create, move -> 200 with both moves, GET shows the same game', async () => {
    const { gameId } = view(await create({ humanColor: 'black' }));
    ai.answers.push([6, 6]);
    const res = await move({ gameId, row: 7, col: 7 }).expect(200);
    expect(res.body).toMatchObject({
      yourMove: [7, 7],
      moves: [
        [7, 7],
        [6, 6],
      ],
      toMove: 'black',
    });
    expect(view(res).aiMove?.move).toEqual([6, 6]);

    const got = await request(app.getHttpServer())
      .get(`/api/game/${gameId}`)
      .expect(200);
    expect(view(got).moves).toEqual([
      [7, 7],
      [6, 6],
    ]);
  });

  it.each([
    ['no color', {}],
    ['unknown color', { humanColor: 'red' }],
    ['unknown opponent', { humanColor: 'black', opponent: 'expert' }],
    ['an extra field', { humanColor: 'black', cheat: true }],
  ])('create with %s -> 400', async (_, body) => {
    await create(body).expect(400);
  });

  it.each([
    ['the old x, y fields', { x: 7, y: 7 }],
    ['row 15', { row: 15, col: 7 }],
    ['a negative column', { row: 7, col: -1 }],
    ['row as text', { row: '7', col: 7 }],
    ['a fraction', { row: 7.5, col: 7 }],
    ['no col', { row: 7 }],
  ])(
    'move with %s -> 400 (checked before the game code runs)',
    async (_, fields) => {
      const { gameId } = view(await create({ humanColor: 'black' }));
      await move({ gameId, ...fields }).expect(400);
    },
  );

  it('a gameId that is not a UUID -> 400; an unknown one -> 404', async () => {
    await move({ gameId: 'abc', row: 7, col: 7 }).expect(400);
    await move({
      gameId: '00000000-0000-4000-8000-000000000000',
      row: 7,
      col: 7,
    }).expect(404);
    await request(app.getHttpServer()).get('/api/game/abc').expect(400);
  });

  it('"My games" needs a player id; without a database the list is empty', async () => {
    const mine = () => request(app.getHttpServer()).get('/api/game/mine');
    await mine().expect(400);
    await mine().set('X-Player-Id', 'me').expect(400);
    const id = '00000000-0000-4000-8000-000000000000';
    expect((await mine().set('X-Player-Id', id).expect(200)).body).toEqual([]);

    const player = (value: string) =>
      create({ humanColor: 'black' }).set('X-Player-Id', value);
    await player('me').expect(400);
    await player(id).expect(201);
  });

  it('without a database there are no accounts, and the page can know that', async () => {
    const server = app.getHttpServer();
    const me = await request(server).get('/api/auth/me').expect(200);
    expect(me.body).toEqual({
      available: false,
      username: null,
      admin: false,
    });
    const account = { username: 'leo', password: 'correct horse' };
    await request(server).post('/api/auth/register').send(account).expect(503);
    await request(server).post('/api/auth/login').send(account).expect(503);
    await request(server).post('/api/auth/logout').expect(204);
  });

  it('a taken point -> 400 with a reason', async () => {
    const { gameId } = view(await create({ humanColor: 'black' }));
    ai.answers.push([6, 6]);
    await move({ gameId, row: 7, col: 7 }).expect(200);
    const res = await move({ gameId, row: 6, col: 6 }).expect(400);
    expect((res.body as { message: string }).message).toContain(
      'already taken',
    );
  });

  it('AI unavailable -> 503 with a short message and NO stack trace or internals', async () => {
    const { gameId } = view(await create({ humanColor: 'black' }));
    ai.answers.push(new Error('connect ECONNREFUSED 127.0.0.1:8000'));
    const res = await move({ gameId, row: 7, col: 7 }).expect(503);
    expect(res.body).toEqual({
      statusCode: 503,
      error: 'Service Unavailable',
      message:
        'The AI is unavailable right now. Your move was taken back; please try again.',
    });
    expect(JSON.stringify(res.body)).not.toContain('ECONNREFUSED');
  });

  it('the easy opponent (real TypeScript MinMax) answers through the API too', async () => {
    const res = await create({ humanColor: 'white', opponent: 'easy' }).expect(
      201,
    );
    expect(view(res).moves).toEqual([[7, 7]]); // its opening book: the center
  });
});

describe('Rate limits (per client IP)', () => {
  let app: INestApplication<App>;

  beforeEach(async () => {
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(AiClient)
      .useValue(new FakeAi())
      .compile();
    app = configureApp(module.createNestApplication()) as INestApplication<App>;
    await app.init();
  });

  afterEach(async () => {
    delete process.env.RATE_LIMITS;
    await app.close();
  });

  // supertest connects from this machine (loopback), which 'trust proxy' believes (src/setup.ts), so
  // X-Forwarded-For plays the browser's IP, like Caddy -> Nuxt send it on the server
  const createFrom = (ip: string) =>
    request(app.getHttpServer())
      .post('/api/game/create')
      .set('X-Forwarded-For', ip)
      .send({ humanColor: 'black' });

  it('one IP: create works CREATE_PER_MINUTE times, then 429 with a short message; another IP is not affected', async () => {
    for (let i = 0; i < CREATE_PER_MINUTE; i++) {
      await createFrom('203.0.113.7').expect(201);
    }
    const res = await createFrom('203.0.113.7').expect(429);
    const body = res.body as { message: string };
    expect(body.message).toMatch(/wait a minute/);
    expect(JSON.stringify(body)).not.toMatch(/at .*\.ts|stack/i);
    await createFrom('198.51.100.20').expect(201); // a different player has their own budget
  });

  it('GET /api/health is never limited (Docker asks it all the time)', async () => {
    for (let i = 0; i < OTHER_PER_MINUTE + 5; i++) {
      await request(app.getHttpServer()).get('/api/health').expect(200);
    }
  });

  it('RATE_LIMITS=off turns it off (for load tests)', async () => {
    process.env.RATE_LIMITS = 'off';
    for (let i = 0; i < CREATE_PER_MINUTE + 5; i++) {
      await createFrom('203.0.113.7').expect(201);
    }
  });
});
