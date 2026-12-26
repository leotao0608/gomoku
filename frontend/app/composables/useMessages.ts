/**
 * "Messages" in the account menu, without any HTML (like useGame.ts): your conversations with the site's
 * owner. The owner's account sees the conversations of everybody.
 *
 * Talks to the backend (backend/src/messages/messages.controller.ts). Who may read what is decided there.
 */
import { reactive } from 'vue';
import { callMessages, plainErrorText } from './api';
import type { Category, ContactForm } from './useContact';

/** One line of the list. */
export interface ConversationSummary {
  id: string;
  kind: ContactForm;
  category: Category | null; // only for bugs
  name: string | null;
  username: string | null; // null: a guest
  done: boolean;
  unread: boolean; // is there something you haven't read?
  lastText: string; // how the newest message begins
  lastAt: string;
}

export interface Conversation {
  id: string;
  kind: ContactForm;
  category: Category | null;
  name: string | null;
  email: string | null;
  username: string | null; // null: a guest, who can only be answered by email
  details: string | null; // for bugs: the browser, the window, the game
  done: boolean;
  createdAt: string;
  messages: { id: number; fromAdmin: boolean; text: string; createdAt: string }[]; // the oldest first
}

export function useMessages(deps: { fetch: typeof fetch }) {
  const state = reactive({
    open: false, // is the list (or a conversation) shown?
    list: null as ConversationSummary[] | null, // null: not loaded yet
    current: null as Conversation | null, // the conversation that is shown instead of the list
    unread: 0, // in how many conversations is something new?
    busy: false, // waiting for the server
    error: null as string | null,
  });

  let newest = 0; // the number of the newest request: older answers are thrown away

  /** Ask the server, and use the answer only if nothing else was opened or closed in the meantime. */
  async function ask<T>(request: () => Promise<T>, use: (answer: T) => void): Promise<void> {
    const mine = ++newest;
    state.busy = true;
    state.error = null;
    try {
      const answer = await request();
      if (mine === newest) use(answer);
    } catch (e) {
      if (mine === newest) state.error = plainErrorText(e);
    } finally {
      if (mine === newest) state.busy = false;
    }
  }

  /** Show the list, always freshly loaded. */
  async function open(): Promise<void> {
    state.open = true;
    state.current = null;
    void countUnread();
    await ask(
      () => callMessages<ConversationSummary[]>(deps.fetch, 'GET', ''),
      (list) => (state.list = list),
    );
  }

  /** Show one conversation. What is new in it counts as read from now on. */
  async function show(id: string): Promise<void> {
    await ask(
      () => callMessages<Conversation>(deps.fetch, 'POST', `/${id}/open`),
      (conversation) => (state.current = conversation),
    );
    await countUnread();
  }

  /** Answer in the open conversation. */
  async function reply(text: string): Promise<void> {
    const id = state.current?.id;
    if (!id || state.busy) return;
    await ask(
      () => callMessages<Conversation>(deps.fetch, 'POST', `/${id}/reply`, { text }),
      (conversation) => (state.current = conversation),
    );
  }

  /** Only for the owner: this conversation needs nothing more (or it does after all). */
  async function setDone(done: boolean): Promise<void> {
    const conversation = state.current;
    if (!conversation || state.busy) return;
    await ask(
      () => callMessages<null>(deps.fetch, 'POST', `/${conversation.id}/done`, { done }),
      () => (conversation.done = done),
    );
  }

  /** For the number in the account menu. If it fails, the old number stays: nobody asked for it. */
  async function countUnread(): Promise<void> {
    try {
      state.unread = (await callMessages<{ unread: number }>(deps.fetch, 'GET', '/unread')).unread;
    } catch {
      // see above
    }
  }

  function close(): void {
    newest++;
    state.open = false;
    state.current = null;
    state.busy = false;
    state.error = null;
  }

  /** Someone logged in or out: everything belongs to somebody else now. */
  function reset(): void {
    close();
    state.list = null;
    state.unread = 0;
  }

  return { state, open, show, reply, setDone, countUnread, close, reset };
}
