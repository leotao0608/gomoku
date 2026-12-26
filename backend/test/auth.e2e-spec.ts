/**
 * Accounts, with the whole backend and a real PostgreSQL (test-database.ts).
 * Run only these: npm run test:e2e -- auth
 */
import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types';
import { AiClient } from '../src/ai/ai.client';
import { AppModule } from '../src/app.module';
import type { GameSummary } from '../src/game/game.repository';
import type { GameView } from '../src/game/game.service';
import { PASSWORD_PER_MINUTE } from '../src/rate-limit';
import { configureApp } from '../src/setup';
import { createTestDatabase, describeWithDatabase } from './test-database';
import type { TestDatabase } from './test-database';

const PASSWORD = 'correct horse';

describeWithDatabase('Accounts', () => {
  let db: TestDatabase;
  let app: INestApplication<App>;

  beforeEach(async () => {
    db = await createTestDatabase();
    process.env.DATABASE_URL = db.url;
    process.env.RATE_LIMITS = 'off';
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(AiClient)
      .useValue({})
      .compile();
    module.useLogger(false);
    app = configureApp(module.createNestApplication()) as INestApplication<App>;
    await app.init();
  });
  afterEach(async () => {
    delete process.env.DATABASE_URL;
    delete process.env.RATE_LIMITS;
    await app.close();
    await db.drop();
  });

  /** A browser: keeps its cookies, and has its own player id for games as a guest. */
  const browser = () => {
    const agent = request.agent(app.getHttpServer());
    const playerId = randomUUID();
    const post = (path: string, body: object = {}) =>
      agent.post(`/api/${path}`).set('X-Player-Id', playerId).send(body);
    const get = (path: string) =>
      agent.get(`/api/${path}`).set('X-Player-Id', playerId);
    return {
      post,
      get,
      register: (username: string, password = PASSWORD) =>
        post('auth/register', { username, password }),
      login: (username: string, password = PASSWORD) =>
        post('auth/login', { username, password }),
      me: async () =>
        ((await get('auth/me').expect(200)).body as { username: string | null })
          .username,
      /** Start a game against easy; you are Black, so the AI isn't asked. */
      newGame: async (): Promise<string> => {
        const body = { humanColor: 'black', opponent: 'easy' };
        const res = await post('game/create', body).expect(201);
        return (res.body as GameView).gameId;
      },
      myGames: async (): Promise<string[]> => {
        const res = await get('game/mine').expect(200);
        return (res.body as GameSummary[]).map((g) => g.gameId);
      },
    };
  };
  const message = (res: { body: unknown }) =>
    (res.body as { message: string | string[] }).message;
  const count = async (table: string): Promise<number> =>
    (await db.pool.query(`SELECT * FROM ${table}`)).rows.length;

  it('register, log out, log in again', async () => {
    const leo = browser();
    expect(await leo.me()).toBeNull();
    const res = await leo.register('Leo').expect(201);
    expect(res.body).toEqual({
      available: true,
      username: 'Leo',
      admin: false,
    });
    expect(await leo.me()).toBe('Leo');

    await leo.post('auth/logout').expect(204);
    expect(await leo.me()).toBeNull();
    expect(await count('sessions')).toBe(0);
    await leo.login('leo').expect(200); // capitals don't matter in the name
    expect(await leo.me()).toBe('Leo');
    expect(await browser().me()).toBeNull(); // someone else is still a guest
  });

  it('the cookie: not readable for scripts, not sent by other sites, https only behind https', async () => {
    const cookie = async (proto: string): Promise<string> => {
      const res = await browser()
        .register(`user_${proto}`)
        .set('X-Forwarded-Proto', proto)
        .expect(201);
      return (res.headers['set-cookie'] as unknown as string[])[0];
    };
    const plain = await cookie('http');
    expect(plain).toMatch(/; Path=\/api;.*HttpOnly; SameSite=Lax$/);
    expect(plain).not.toContain('Secure');
    expect(await cookie('https')).toContain('; Secure');
  });

  it('neither the password nor the token can be read in the database', async () => {
    const res = await browser().register('leo').expect(201);
    const cookie = (res.headers['set-cookie'] as unknown as string[])[0];
    const token = /=([^;]+)/.exec(cookie)![1];
    const users = await db.pool.query('SELECT * FROM users');
    const sessions = await db.pool.query('SELECT * FROM sessions');
    const everything = JSON.stringify([users.rows, sessions.rows]);
    expect(everything).toContain('scrypt$');
    expect(everything).not.toContain(PASSWORD);
    expect(everything).not.toContain(token);
  });

  it('refuses names that are taken (also in capitals) or not allowed, and weak passwords', async () => {
    await browser().register('leo').expect(201);
    const guest = browser();
    const taken = await guest.register('LEO').expect(409);
    expect(message(taken)).toBe('This username is already taken.');
    for (const name of ['ab', 'a'.repeat(21), 'le o', 'leo!', ''])
      expect(message(await guest.register(name).expect(400))).toEqual([
        'The username needs 3 to 20 letters, digits, "_" or "-".',
      ]);
    const short = await guest.register('mia', '1234567').expect(400);
    expect(message(short)).toEqual([
      'The password needs at least 8 characters.',
    ]);
    await guest.register('mia', 'x'.repeat(129)).expect(400);
    await guest.register('mia-mia-mia', 'Mia-Mia-Mia').expect(400);
    await guest.post('auth/register', { username: 'mia' }).expect(400);
    expect(await guest.me()).toBeNull();
    expect(await count('users')).toBe(1);
  });

  it('two people who register the same name at the same moment: one gets it', async () => {
    const answers = await Promise.all([
      browser().register('leo'),
      browser().register('Leo'),
    ]);
    expect(answers.map((r) => r.status).sort()).toEqual([201, 409]);
  });

  it('a wrong login: the same answer for a wrong password and an unknown name', async () => {
    await browser().register('leo').expect(201);
    const guest = browser();
    const wrong = await guest.login('leo', 'wrong horse').expect(401);
    const unknown = await guest.login('nobody').expect(401);
    expect(wrong.body).toEqual(unknown.body);
    expect(message(wrong)).toBe('Wrong username or password.');
    const injection = await guest.login("' OR 1=1 --").expect(401);
    expect(injection.body).toEqual(wrong.body);
    expect(await guest.me()).toBeNull();
  });

  it('a login ends when its time is over', async () => {
    const leo = browser();
    await leo.register('leo').expect(201);
    await db.pool.query('UPDATE sessions SET expires_at = now()');
    expect(await leo.me()).toBeNull();
    await leo.login('leo').expect(200);
    expect(await count('sessions')).toBe(1); // the old one was tidied up
  });

  it('games belong to the account or to the browser, and never move', async () => {
    const laptop = browser();
    const asGuest = await laptop.newGame();
    await laptop.register('leo').expect(201);
    expect(await laptop.myGames()).toEqual([]);
    const asLeo = await laptop.newGame();
    expect(await laptop.myGames()).toEqual([asLeo]);

    const phone = browser(); // the same account on another device
    await phone.login('leo').expect(200);
    expect(await phone.myGames()).toEqual([asLeo]);

    await laptop.post('auth/logout').expect(204);
    expect(await laptop.myGames()).toEqual([asGuest]);
    await laptop.register('mia').expect(201); // another account in the same browser
    expect(await laptop.myGames()).toEqual([]);
  });

  it('the record counts finished games; guests have none', async () => {
    const leo = browser();
    await leo.get('game/record').expect(401);
    await leo.register('leo').expect(201);
    const none = { won: 0, lost: 0, drawn: 0 };
    const id = await leo.newGame();
    const res = await leo.get('game/record').expect(200);
    expect(res.body).toEqual([
      { opponent: 'easy', ...none },
      { opponent: 'medium', ...none },
      { opponent: 'hard', ...none },
    ]);
    await db.pool.query(`UPDATE games SET status = 'black_won' WHERE id = $1`, [
      id,
    ]);
    const after = await leo.get('game/record').expect(200);
    expect(after.body).toContainEqual({ opponent: 'easy', ...none, won: 1 });
  });

  it('a new password: the old one stops working, and other browsers are logged out', async () => {
    const [laptop, phone] = [browser(), browser()];
    await laptop.register('leo').expect(201);
    await phone.login('leo').expect(200);
    const change = (password: string, newPassword: string) =>
      laptop.post('auth/password', { password, newPassword });
    const wrong = await change('wrong horse', 'battery staple').expect(403);
    expect(message(wrong)).toBe('The password is wrong.');
    await change(PASSWORD, 'short').expect(400);
    expect(await phone.me()).toBe('leo'); // nothing has changed so far

    await change(PASSWORD, 'battery staple').expect(204);
    expect(await laptop.me()).toBe('leo');
    expect(await phone.me()).toBeNull();
    await phone.login('leo').expect(401);
    await phone.login('leo', 'battery staple').expect(200);
  });

  it('deleting an account deletes its games and stones, and nobody else is affected', async () => {
    const [leo, mia, guest] = [browser(), browser(), browser()];
    await leo.register('leo').expect(201);
    await mia.register('mia').expect(201);
    const game = await leo.newGame();
    const others = [await mia.newGame(), await guest.newGame()];
    for (const gameId of [game, others[0]])
      await leo.post('game/move', { gameId, row: 7, col: 7 }).expect(200);
    expect(await count('moves')).toBe(4);

    await leo.post('auth/delete', { password: 'wrong horse' }).expect(403);
    expect(await count('users')).toBe(2);
    await leo.post('auth/delete', { password: PASSWORD }).expect(204);
    expect(await leo.me()).toBeNull();
    await leo.login('leo').expect(401);
    expect(await count('users')).toBe(1);
    expect(await count('games')).toBe(2);
    expect(await count('moves')).toBe(2);
    expect(await mia.myGames()).toEqual([others[0]]);
    expect(await guest.myGames()).toEqual([others[1]]);
    await browser().register('leo').expect(201); // the name is free again
  });

  it('guests cannot change a password or delete an account', async () => {
    const guest = browser();
    const body = { password: PASSWORD, newPassword: 'battery staple' };
    await guest.post('auth/password', body).expect(401);
    await guest.post('auth/delete', { password: PASSWORD }).expect(401);
    await guest.post('auth/logout').expect(204); // harmless
  });

  it('too many tries from one address -> 429', async () => {
    delete process.env.RATE_LIMITS;
    const guest = browser();
    for (let i = 0; i < PASSWORD_PER_MINUTE; i++)
      await guest.login('nobody').expect(401);
    await guest.login('nobody').expect(429);
  });

  it('the database breaks -> 503 with a short message, nothing internal', async () => {
    const leo = browser();
    await leo.register('leo').expect(201);
    await db.pool.query('ALTER TABLE sessions RENAME TO broken');
    const res = await leo.get('auth/me').expect(503);
    expect(message(res)).toBe(
      'Accounts are unavailable right now. Please try again in a moment.',
    );
  });
});
