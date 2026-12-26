/**
 * Messages to the site's owner, with the whole backend and a real PostgreSQL (test-database.ts).
 * Run only these: npm run test:e2e -- messages
 */
import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types';
import { AiClient } from '../src/ai/ai.client';
import { AppModule } from '../src/app.module';
import type { Account } from '../src/auth/auth.controller';
import type { ConversationSummary } from '../src/messages/messages.repository';
import type { Conversation } from '../src/messages/messages.service';
import { MESSAGES_PER_MINUTE } from '../src/rate-limit';
import { configureApp } from '../src/setup';
import { createTestDatabase, describeWithDatabase } from './test-database';
import type { TestDatabase } from './test-database';

const PASSWORD = 'correct horse';
const CONTACT = {
  kind: 'contact',
  name: 'Mia',
  email: 'mia@example.com',
  text: 'Hello!',
};
const BUG = { kind: 'bug', category: 'ui', text: 'The board is upside down.' };

describeWithDatabase('Messages', () => {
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

  /** A browser that keeps its cookies. With a name: signed up. */
  const browser = async (username?: string) => {
    const agent = request.agent(app.getHttpServer());
    const post = (path: string, body: object = {}) =>
      agent.post(`/api/${path}`).send(body);
    const get = (path: string) => agent.get(`/api/${path}`);
    if (username)
      await post('auth/register', { username, password: PASSWORD }).expect(201);
    return {
      post,
      get,
      list: async () =>
        (await get('messages').expect(200)).body as ConversationSummary[],
      unread: async () =>
        ((await get('messages/unread').expect(200)).body as { unread: number })
          .unread,
      open: async (id: string) =>
        (await post(`messages/${id}/open`).expect(200)).body as Conversation,
    };
  };
  const makeOwner = (username: string) =>
    db.pool.query('UPDATE users SET is_admin = true WHERE username = $1', [
      username,
    ]);
  const owner = async () => {
    const o = await browser('owner');
    await makeOwner('owner');
    return o;
  };
  const message = (res: { body: unknown }) =>
    (res.body as { message: string | string[] }).message;
  const count = async (table: string): Promise<number> =>
    (await db.pool.query(`SELECT * FROM ${table}`)).rows.length;

  it('a guest writes, and the owner reads it: all fields arrive', async () => {
    const guest = await browser();
    await guest.post('messages', CONTACT).expect(204);
    await guest
      .post('messages', { ...BUG, details: 'Browser: Test' })
      .expect(204);

    const me = await owner();
    const [bug, contact] = await me.list(); // the newest first
    expect(contact).toEqual({
      id: expect.any(String) as string,
      kind: 'contact',
      category: null,
      name: 'Mia',
      username: null,
      done: false,
      unread: true,
      lastText: 'Hello!',
      lastAt: expect.any(String) as string,
    });
    expect(await me.open(contact.id)).toMatchObject({
      email: 'mia@example.com',
      messages: [{ fromAdmin: false, text: 'Hello!' }],
    });
    expect(await me.open(bug.id)).toMatchObject({
      kind: 'bug',
      category: 'ui',
      name: null,
      email: null,
      details: 'Browser: Test',
    });
  });

  it('a conversation: question, answer, question, with the unread count on both sides', async () => {
    const mia = await browser('mia');
    const me = await owner();
    await mia.post('messages', CONTACT).expect(204);
    await mia.post('messages', BUG).expect(204);
    expect([await me.unread(), await mia.unread()]).toEqual([2, 0]);

    const { id } = (await me.list()).find((c) => c.kind === 'contact')!;
    await me.open(id);
    expect(await me.unread()).toBe(1); // the bug report is still new
    const answered = await me
      .post(`messages/${id}/reply`, { text: 'Hi Mia' })
      .expect(200);
    expect((answered.body as Conversation).messages).toMatchObject([
      { fromAdmin: false, text: 'Hello!' },
      { fromAdmin: true, text: 'Hi Mia' },
    ]);
    await me.post(`messages/${id}/reply`, { text: 'How are you?' }).expect(200);
    expect([await me.unread(), await mia.unread()]).toEqual([1, 1]); // conversations, not messages

    const [first] = await mia.list();
    expect(first).toMatchObject({ id, unread: true, lastText: 'How are you?' });
    expect((await mia.open(id)).messages).toHaveLength(3);
    expect(await mia.unread()).toBe(0);
    await mia.post(`messages/${id}/reply`, { text: 'Fine!' }).expect(200);
    expect(await me.unread()).toBe(2);
  });

  it("nobody can read, answer or close somebody else's conversation", async () => {
    const mia = await browser('mia');
    await mia.post('messages', CONTACT).expect(204);
    const [{ id }] = await mia.list();

    const eve = await browser('eve');
    expect(await eve.list()).toEqual([]);
    expect(await eve.unread()).toBe(0);
    const text = 'I am the owner!';
    await eve.post(`messages/${id}/open`).expect(404);
    await eve.post(`messages/${id}/reply`, { text }).expect(404);
    await eve.post(`messages/${id}/done`, { done: true }).expect(403);
    await mia.post(`messages/${id}/done`, { done: true }).expect(403);

    const guest = await browser();
    await guest.get('messages').expect(401);
    await guest.get('messages/unread').expect(401);
    await guest.post(`messages/${id}/open`).expect(401);
    await guest.post(`messages/${id}/reply`, { text }).expect(401);
    await guest.post(`messages/${id}/done`, { done: true }).expect(401);
    expect(await count('messages')).toBe(1);
  });

  it('no request makes somebody the owner', async () => {
    const eve = await browser();
    const account = { username: 'eve', password: PASSWORD };
    for (const extra of [{ admin: true }, { is_admin: true }])
      await eve.post('auth/register', { ...account, ...extra }).expect(400);
    await eve.post('auth/register', account).expect(201);
    await eve.post('messages', { ...CONTACT, fromAdmin: true }).expect(400);
    const me = async () => (await eve.get('auth/me')).body as Account;
    expect((await me()).admin).toBe(false);
    await makeOwner('eve'); // only at the database, and it counts at once
    expect((await me()).admin).toBe(true);
    const again = await eve.post('auth/login', account).expect(200);
    expect((again.body as Account).admin).toBe(true);
  });

  it('done: goes to the end of the list, and is open again when the visitor writes', async () => {
    const mia = await browser('mia');
    const me = await owner();
    await mia.post('messages', { ...CONTACT, text: 'first' }).expect(204);
    await mia.post('messages', { ...CONTACT, text: 'second' }).expect(204);
    const texts = async (b: typeof me) =>
      (await b.list()).map((c) => `${c.lastText}${c.done ? ' (done)' : ''}`);
    const { id } = (await me.list())[0];
    await me.post(`messages/${id}/done`, { done: true }).expect(204);
    expect(await texts(me)).toEqual(['first', 'second (done)']);
    expect((await mia.list())[0].lastText).toBe('second'); // for visitors only the time counts

    await me.post(`messages/${id}/reply`, { text: 'answer' }).expect(200);
    expect(await texts(me)).toEqual(['first', 'answer (done)']);
    await mia.post(`messages/${id}/reply`, { text: 'third' }).expect(200);
    expect(await texts(me)).toEqual(['third', 'first']);
    await me.post(`messages/${randomUUID()}/done`, { done: true }).expect(404);
  });

  it('a guest can only be answered by email', async () => {
    await (await browser()).post('messages', CONTACT).expect(204);
    const me = await owner();
    const [{ id }] = await me.list();
    const res = await me.post(`messages/${id}/reply`, { text: 'Hi' });
    expect(res.status).toBe(400);
    expect(message(res)).toContain('by email');
    expect(await count('messages')).toBe(1);
  });

  it('says what is missing or wrong, and saves nothing', async () => {
    const guest = await browser();
    const name = 'Please enter your name (at most 80 characters).';
    const email = 'Please enter a valid email address.';
    const category = 'Please select a category.';
    const text = 'Please write a message (at most 2000 characters).';
    const wrong: [object, string[]][] = [
      [{ kind: 'contact' }, [name, email, text]],
      [{ ...CONTACT, name: '   ', text: ' \n ' }, [name, text]],
      [{ ...CONTACT, name: 'x'.repeat(81) }, [name]],
      [{ ...CONTACT, email: 'mia@example' }, [email]],
      [{ ...CONTACT, text: 'x'.repeat(2001) }, [text]],
      [{ ...CONTACT, text: { a: 1 } }, [text]],
      [{ kind: 'bug' }, [category, text]],
      [{ ...BUG, category: 'weather' }, [category]],
      [{ ...BUG, email: 'nonsense' }, [email]], // optional, but if given it must be one
    ];
    for (const [body, errors] of wrong)
      expect(message(await guest.post('messages', body).expect(400))).toEqual(
        errors,
      );
    await guest.post('messages', { ...CONTACT, kind: 'spam' }).expect(400);
    expect(await count('conversations')).toBe(0);
  });

  it('keeps any text exactly as it is, also HTML and SQL; empty fields of a bug report are no fields', async () => {
    const text = `<script>alert(1)</script>\n'); DROP TABLE messages; -- 你好 😀`;
    const mia = await browser('mia');
    await mia
      .post('messages', { ...BUG, name: '', email: ' ', text: ` ${text}\0 ` })
      .expect(204);
    const [{ id }] = await mia.list();
    const conversation = await mia.open(id);
    expect(conversation).toMatchObject({ name: null, email: null });
    expect(conversation.messages[0].text).toBe(text);
    await mia.post('messages', { ...BUG, text: '😀'.repeat(2000) }).expect(204);
  });

  it('deleting the account deletes its messages, but not those of others', async () => {
    const mia = await browser('mia');
    await mia.post('messages', CONTACT).expect(204);
    await (await browser()).post('messages', CONTACT).expect(204);
    await mia.post('auth/delete', { password: PASSWORD }).expect(204);
    expect([await count('conversations'), await count('messages')]).toEqual([
      1, 1,
    ]);
  });

  it(`at most ${MESSAGES_PER_MINUTE} new messages a minute from one address`, async () => {
    delete process.env.RATE_LIMITS;
    const guest = await browser();
    for (let i = 0; i < MESSAGES_PER_MINUTE; i++)
      await guest.post('messages', CONTACT).expect(204);
    await guest.post('messages', CONTACT).expect(429);
  });

  it('a broken database: 503 instead of a crash', async () => {
    const mia = await browser('mia');
    await db.pool.query('DROP TABLE messages');
    const res = await mia.post('messages', CONTACT).expect(503);
    expect(message(res)).toContain('unavailable right now');
    expect(await count('conversations')).toBe(0); // not half a conversation
    await mia.get('messages').expect(503);
  });
});
