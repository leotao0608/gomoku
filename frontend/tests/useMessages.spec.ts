/**
 * Tests for the forms "Contact me" and "Report a bug" (app/composables/useContact.ts) and for "Messages"
 * (useMessages.ts), with a fake backend. Run: npm test
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { useContact } from '../app/composables/useContact';
import { useMessages } from '../app/composables/useMessages';
import type { Conversation, ConversationSummary } from '../app/composables/useMessages';

type Answer = [number, unknown] | 'offline' | Promise<[number, unknown]>;
let answers: Record<string, Answer[]>; // for each request, e.g. 'GET /unread', the next answers
let requests: { what: string; body: unknown }[];

const fakeFetch: typeof fetch = async (input, init) => {
  const what = `${init?.method} ${String(input).replace('/api/messages', '')}`;
  requests.push({ what, body: init?.body ? JSON.parse(init.body as string) : undefined });
  const next = await answers[what]?.shift();
  if (!next || next === 'offline') throw new TypeError('Failed to fetch');
  const [status, data] = next;
  return new Response(status === 204 ? null : JSON.stringify(data), { status });
};
const err = (statusCode: number, message: string): [number, unknown] => [statusCode, { statusCode, message, error: 'x' }];
/** An answer that comes only when you call reply(). */
function later() {
  let reply!: (x: [number, unknown]) => void;
  const answer = new Promise<[number, unknown]>((resolve) => (reply = resolve));
  return { answer, reply };
}
beforeEach(() => {
  answers = {};
  requests = [];
});

describe('useContact', () => {
  const FIELDS = { name: 'Mia', email: 'mia@example.com', category: 'ui' as const, text: 'Hello!' };
  let c: ReturnType<typeof useContact>;
  beforeEach(() => (c = useContact({ fetch: fakeFetch, details: () => 'Browser: Test' })));

  it('sends a message, without what only a bug report has', async () => {
    c.open('contact');
    answers['POST '] = [[204, null]];
    await c.send(FIELDS);
    expect(requests[0]!.body).toEqual({ kind: 'contact', name: 'Mia', email: 'mia@example.com', text: 'Hello!' });
    expect(c.state).toMatchObject({ form: 'contact', sent: true, busy: false, error: null });
    c.close();
    expect(c.state).toMatchObject({ form: null, sent: false });
  });

  it('sends a bug report with its category and the details', async () => {
    c.open('bug');
    answers['POST '] = [[204, null]];
    await c.send(FIELDS);
    expect(requests[0]!.body).toEqual({ kind: 'bug', ...FIELDS, details: 'Browser: Test' });
  });

  it('if it fails, says why; another form starts without the error', async () => {
    c.open('contact');
    answers['POST '] = [err(400, 'Please enter a valid email address.'), 'offline'];
    await c.send(FIELDS);
    expect(c.state).toMatchObject({ sent: false, busy: false, error: 'Please enter a valid email address.' });
    await c.send(FIELDS);
    expect(c.state.error).toContain("Can't reach the server");
    c.open('bug');
    expect(c.state.error).toBeNull();
  });

  it('a second click while it is being sent sends nothing', async () => {
    c.open('contact');
    const { answer, reply } = later();
    answers['POST '] = [answer];
    const first = c.send(FIELDS);
    await c.send(FIELDS);
    expect(requests).toHaveLength(1);
    reply([204, null]);
    await first;
    expect(c.state.sent).toBe(true);
  });
});

describe('useMessages', () => {
  const ROW: ConversationSummary = {
    id: 'c1',
    kind: 'contact',
    category: null,
    name: 'Mia',
    username: 'mia',
    done: false,
    unread: true,
    lastText: 'Hello!',
    lastAt: '2026-12-26T14:05:00.000Z',
  };
  const message = (id: number, text: string) => ({ id, fromAdmin: false, text, createdAt: ROW.lastAt });
  const conversation = (...texts: string[]): Conversation => ({
    id: 'c1',
    kind: 'contact',
    category: null,
    name: 'Mia',
    email: 'mia@example.com',
    username: 'mia',
    details: null,
    done: false,
    createdAt: ROW.lastAt,
    messages: texts.map((t, i) => message(i, t)),
  });
  let m: ReturnType<typeof useMessages>;
  beforeEach(() => (m = useMessages({ fetch: fakeFetch })));

  async function inConversation(): Promise<void> {
    answers['GET '] = [[200, [ROW]]];
    answers['GET /unread'] = [[200, { unread: 1 }], [200, { unread: 0 }]];
    answers['POST /c1/open'] = [[200, conversation('Hello!')]];
    await m.open();
    await m.show('c1');
  }

  it('the list, one conversation, an answer, and back to a fresh list', async () => {
    await inConversation();
    expect(m.state.list).toEqual([ROW]);
    expect(m.state.current?.messages).toHaveLength(1);
    expect(m.state.unread).toBe(0); // opening it counts as reading it

    answers['POST /c1/reply'] = [[200, conversation('Hello!', 'Hi')]];
    await m.reply('Hi');
    expect(requests.at(-1)).toEqual({ what: 'POST /c1/reply', body: { text: 'Hi' } });
    expect(m.state.current?.messages.at(-1)?.text).toBe('Hi');

    answers['GET '] = [[200, []]];
    await m.open();
    expect(m.state).toMatchObject({ open: true, current: null, list: [] });
  });

  it('if an answer fails, the conversation stays as it is', async () => {
    await inConversation();
    answers['POST /c1/reply'] = [err(429, 'Too many requests')];
    await m.reply('Hi');
    expect(m.state).toMatchObject({ busy: false, error: 'Too many requests' });
    expect(m.state.current?.messages).toHaveLength(1);
  });

  it('done, and not done if the server refuses', async () => {
    await inConversation();
    answers['POST /c1/done'] = [[204, null], 'offline'];
    await m.setDone(true);
    expect(m.state.current?.done).toBe(true);
    await m.setDone(false);
    expect(m.state.current?.done).toBe(true);
    expect(m.state.error).toContain("Can't reach the server");
  });

  it('an answer that comes after closing or signing out is thrown away', async () => {
    const { answer, reply } = later();
    answers['GET '] = [answer];
    const loading = m.open();
    m.reset();
    reply([200, [ROW]]);
    await loading;
    expect(m.state).toMatchObject({ open: false, list: null, busy: false });

    const slow = later();
    answers['POST /c1/open'] = [slow.answer];
    const opening = m.show('c1');
    m.close();
    slow.reply([200, conversation('Hello!')]);
    await opening;
    expect(m.state.current).toBeNull();
  });

  it('counting in the background: a failure changes nothing and shows no error', async () => {
    answers['GET /unread'] = [[200, { unread: 3 }], 'offline'];
    await m.countUnread();
    await m.countUnread();
    expect(m.state).toMatchObject({ unread: 3, error: null });
  });
});
