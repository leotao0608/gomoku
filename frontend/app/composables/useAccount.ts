/**
 * The account of the person at this browser, without any HTML (like useGame.ts): who is logged in, and
 * the forms to log in, register, change the password and delete the account.
 *
 * Talks to the backend (backend/src/auth/auth.controller.ts). The login itself is a cookie that the
 * browser sends by itself; this code can't even read it, so it asks "who am I?" (GET /api/auth/me).
 */
import { reactive } from 'vue';
import { callAuth, plainErrorText } from './api';

/** What GET /api/auth/me, register and login answer. */
export interface Account {
  available: boolean; // false: this server has no accounts
  username: string | null; // null: a guest
}

export type AccountForm = 'login' | 'register' | 'password' | 'delete';

export function useAccount(deps: { fetch: typeof fetch }) {
  const state = reactive({
    available: false, // also false until the server has answered: no "Sign in" that flickers
    username: null as string | null,
    form: null as AccountForm | null, // which form is open
    busy: false, // waiting for the server
    error: null as string | null,
    done: null as string | null, // it worked: shown in place of the form
  });

  function show(account: Account): void {
    state.available = account.available;
    state.username = account.username;
  }

  /** Ask the server who is logged in. If it can't be reached, everything stays as it is. */
  async function load(): Promise<void> {
    try {
      show(await callAuth<Account>(deps.fetch, 'GET', 'me'));
    } catch {
      // the game itself will tell that the server is down
    }
  }

  function open(form: AccountForm): void {
    state.form = form;
    state.error = null;
    state.done = null;
  }

  function close(): void {
    state.form = null;
    state.error = null;
    state.done = null;
  }

  /** Send something, one at a time. true: it worked. */
  async function run(work: () => Promise<void>): Promise<boolean> {
    if (state.busy) return false;
    state.busy = true;
    state.error = null;
    try {
      await work();
      return true;
    } catch (e) {
      state.error = plainErrorText(e);
      return false;
    } finally {
      state.busy = false;
    }
  }

  async function enter(path: 'login' | 'register', username: string, password: string): Promise<void> {
    const body = { username: username.trim(), password };
    const ok = await run(async () => show(await callAuth<Account>(deps.fetch, 'POST', path, body)));
    if (ok) close();
  }
  const login = (username: string, password: string) => enter('login', username, password);
  const register = (username: string, password: string) => enter('register', username, password);

  async function logout(): Promise<void> {
    await run(async () => {
      await callAuth(deps.fetch, 'POST', 'logout');
      state.username = null;
    });
  }

  async function changePassword(password: string, newPassword: string): Promise<void> {
    await run(async () => {
      await callAuth(deps.fetch, 'POST', 'password', { password, newPassword });
      state.done = 'Your password is changed. All other devices are signed out.';
    });
  }

  async function deleteAccount(password: string): Promise<void> {
    await run(async () => {
      await callAuth(deps.fetch, 'POST', 'delete', { password });
      state.username = null;
      state.done = 'Your account and its games are deleted.';
    });
  }

  return { state, load, open, close, login, register, logout, changePassword, deleteAccount };
}
