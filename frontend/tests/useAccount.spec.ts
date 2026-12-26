/**
 * Tests for logging in and the other account forms (app/composables/useAccount.ts), with a fake backend.
 * Run: npm test
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { useAccount } from '../app/composables/useAccount';

describe('useAccount', () => {
  let answers: ([number, unknown] | 'offline' | Promise<[number, unknown]>)[];
  let requests: { method?: string; url: string; body: unknown }[];
  let a: ReturnType<typeof useAccount>;

  beforeEach(() => {
    answers = [];
    requests = [];
    a = useAccount({
      fetch: async (input, init) => {
        const body = init?.body ? JSON.parse(init.body as string) : undefined;
        requests.push({ method: init?.method, url: String(input), body });
        const next = await answers.shift();
        if (!next || next === 'offline') throw new TypeError('Failed to fetch');
        const [status, data] = next;
        return new Response(status === 204 ? null : JSON.stringify(data), { status });
      },
    });
  });
  const err = (statusCode: number, message: string | string[]): [number, unknown] => [
    statusCode,
    { statusCode, message, error: 'x' },
  ];
  async function loggedIn(): Promise<void> {
    answers.push([200, { available: true, username: 'leo' }]);
    await a.load();
  }

  it('asks the server who is logged in; without an answer nothing changes', async () => {
    expect(a.state).toMatchObject({ available: false, username: null });
    await loggedIn();
    expect(a.state).toMatchObject({ available: true, username: 'leo' });
    answers.push('offline');
    await a.load();
    expect(a.state).toMatchObject({ available: true, username: 'leo', error: null });
  });

  it('knows if it is the owner, and forgets it when they sign out', async () => {
    answers.push([200, { available: true, username: 'leo', admin: true }], [204, null]);
    await a.load();
    expect(a.state.admin).toBe(true);
    await a.logout();
    expect(a.state).toMatchObject({ available: true, username: null, admin: false });
  });

  it('knows whether you are a guest only after asking, even if the server is down', async () => {
    let reply!: (x: [number, unknown]) => void;
    answers.push(new Promise((resolve) => (reply = resolve)));
    const loading = a.load();
    expect(a.state.asked).toBe(false); // "My games" for guests must not flash up for somebody who is signed in
    reply([200, { available: true, username: 'leo' }]);
    await loading;
    expect(a.state).toMatchObject({ asked: true, username: 'leo' });

    const offline = useAccount({ fetch: () => Promise.reject(new TypeError('Failed to fetch')) });
    await offline.load();
    expect(offline.state).toMatchObject({ asked: true, username: null });
  });

  it.each(['login', 'register'] as const)('%s: sends name and password, then closes the form', async (form) => {
    a.open(form);
    answers.push([200, { available: true, username: 'Leo' }]);
    await a[form](' Leo ', ' my password ');
    expect(requests).toEqual([
      // spaces around the name are a typing mistake; in a password they count
      { method: 'POST', url: `/api/auth/${form}`, body: { username: 'Leo', password: ' my password ' } },
    ]);
    expect(a.state).toMatchObject({ username: 'Leo', form: null, busy: false });
  });

  it('a refused login or name: says why, and the form stays open', async () => {
    a.open('login');
    answers.push(err(401, 'Wrong username or password.'));
    await a.login('leo', 'wrong');
    expect(a.state).toMatchObject({ username: null, form: 'login', error: 'Wrong username or password.' });

    a.open('register');
    expect(a.state.error).toBeNull(); // it was about the other form
    answers.push(err(409, 'This username is already taken.'));
    await a.register('leo', 'my password');
    expect(a.state).toMatchObject({ form: 'register', error: 'This username is already taken.' });
    answers.push('offline');
    await a.register('leo', 'my password');
    expect(a.state.error).toContain("Can't reach the server");
  });

  it('a second click while the first request is running sends nothing', async () => {
    let reply!: (x: [number, unknown]) => void;
    answers.push(new Promise((resolve) => (reply = resolve)));
    const first = a.login('leo', 'my password');
    expect(a.state.busy).toBe(true);
    await a.login('leo', 'my password');
    reply([200, { available: true, username: 'leo' }]);
    await first;
    expect(requests).toHaveLength(1);
  });

  it('log out: only when the server has done it', async () => {
    await loggedIn();
    answers.push('offline');
    await a.logout();
    expect(a.state.username).toBe('leo');
    expect(a.state.error).toContain("Can't reach the server");
    answers.push([204, null]);
    await a.logout();
    expect(a.state).toMatchObject({ username: null, error: null });
  });

  it('change the password: you stay logged in and read that it worked', async () => {
    await loggedIn();
    a.open('password');
    answers.push(err(403, 'The password is wrong.'));
    await a.changePassword('oops', 'battery staple');
    expect(a.state).toMatchObject({ error: 'The password is wrong.', done: null });
    answers.push([204, null]);
    await a.changePassword('correct horse', 'battery staple');
    expect(requests.at(-1)?.body).toEqual({ password: 'correct horse', newPassword: 'battery staple' });
    expect(a.state).toMatchObject({ username: 'leo', form: 'password', error: null });
    expect(a.state.done).toContain('changed');
    a.close();
    expect(a.state).toMatchObject({ form: null, done: null });
  });

  it('delete the account: you are a guest again', async () => {
    await loggedIn();
    a.open('delete');
    answers.push([204, null]);
    await a.deleteAccount('correct horse');
    expect(requests.at(-1)).toEqual({
      method: 'POST',
      url: '/api/auth/delete',
      body: { password: 'correct horse' },
    });
    expect(a.state.username).toBeNull();
    expect(a.state.done).toContain('deleted');
  });
});
