/**
 * The two forms at the bottom of the page, "Contact me" and "Report a bug", without any HTML (like
 * useGame.ts). Guests can use them too. The answers are in useMessages.ts.
 */
import { reactive } from 'vue';
import { callMessages, plainErrorText } from './api';

export type ContactForm = 'contact' | 'bug';
export type Category = 'ai_behavior' | 'ui' | 'performance' | 'suggestion' | 'other';

export const CATEGORY: Record<Category, string> = {
  ai_behavior: 'AI Behavior',
  ui: 'UI',
  performance: 'Performance',
  suggestion: 'General suggestion',
  other: 'Other',
};

// the backend's limits: backend/src/messages/dto/message.dto.ts
export const NAME_MAX = 80;
export const TEXT_MAX = 2000;

/** What is in the fields of a form. */
export interface NewMessage {
  name: string;
  email: string;
  category: Category | ''; // only for bugs; '': nothing selected yet
  text: string;
}

export function useContact(deps: { fetch: typeof fetch; details: () => string }) {
  const state = reactive({
    form: null as ContactForm | null, // which form is open
    busy: false, // waiting for the server
    error: null as string | null,
    sent: false, // it worked: a thank-you in place of the form
  });

  function open(form: ContactForm): void {
    state.form = form;
    state.error = null;
    state.sent = false;
  }

  function close(): void {
    state.form = null;
    state.error = null;
    state.sent = false;
  }

  async function send({ name, email, category, text }: NewMessage): Promise<void> {
    const kind = state.form;
    if (!kind || state.busy) return;
    state.busy = true;
    state.error = null;
    try {
      const body = { kind, name, email, text };
      await callMessages(deps.fetch, 'POST', '', kind === 'bug' ? { ...body, category, details: deps.details() } : body);
      state.sent = true;
    } catch (e) {
      state.error = plainErrorText(e);
    } finally {
      state.busy = false;
    }
  }

  return { state, open, close, send };
}

/** What helps to find a bug. The form says that it is sent along. */
export function bugDetails(gameId: string | undefined): string {
  const lines = [`Browser: ${navigator.userAgent}`, `Window: ${window.innerWidth} x ${window.innerHeight}`];
  if (gameId) lines.push(`Game: ${gameId}`);
  return lines.join('\n').slice(0, 500); // the backend takes no more
}
