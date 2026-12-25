/**
 * "My games": the list of your games, without any HTML (like useGame.ts). Yours means: of your account if
 * you are logged in, otherwise the ones played as a guest in this browser.
 *
 * Talks to the backend (backend/src/game/game.controller.ts):
 *   GET /api/game/mine      the newest games first. Whose games? The request says it: the login cookie
 *                           (useAccount.ts) or the browser's id (player.ts)
 *   GET /api/game/record    how often you won, lost and drew (only for accounts)
 */
import { reactive } from 'vue';
import { callApi, errorText } from './api';
import type { Color, OpponentKind, Status } from './useGame';

/** One line of the list. */
export interface GameSummary {
  gameId: string;
  humanColor: Color;
  opponent: OpponentKind;
  status: Status;
  createdAt: string; // when the game started, e.g. "2026-12-24T14:05:00.000Z"
}

/** How often you won, lost and drew against one level of the AI. */
export interface LevelRecord {
  opponent: OpponentKind;
  won: number;
  lost: number;
  drawn: number;
}

export const LEVEL: Record<OpponentKind, string> = { easy: 'Easy', medium: 'Medium', hard: 'Hard' };

export function useMyGames(deps: { fetch: typeof fetch }) {
  const state = reactive({
    open: false, // is the list shown?
    games: null as GameSummary[] | null, // null: not loaded yet
    record: null as LevelRecord[] | null, // null: a guest, or not loaded yet
    loading: false,
    error: null as string | null,
  });

  let newest = 0; // the number of the newest request: older answers are thrown away

  /** Show the list, always freshly loaded. */
  async function open(loggedIn: boolean): Promise<void> {
    const mine = ++newest;
    state.open = true;
    state.loading = true;
    state.error = null;
    try {
      const [games, record] = await Promise.all([
        callApi<GameSummary[]>(deps.fetch, 'GET', 'mine'),
        loggedIn ? callApi<LevelRecord[]>(deps.fetch, 'GET', 'record') : null,
      ]);
      if (mine !== newest) return;
      state.games = games;
      state.record = record;
    } catch (e) {
      if (mine === newest) state.error = errorText(e);
    } finally {
      if (mine === newest) state.loading = false;
    }
  }

  function close(): void {
    state.open = false;
  }

  /** Someone logged in or out: the loaded games belong to somebody else now. */
  function reset(): void {
    newest++;
    state.games = null;
    state.record = null;
    state.loading = false;
    state.error = null;
  }

  return { state, open, close, reset };
}

/** How the game ended, from your side. */
export function resultText({ status, humanColor }: Pick<GameSummary, 'status' | 'humanColor'>): string {
  if (status === 'playing') return 'Not finished';
  if (status === 'tie') return 'Draw';
  return status === `${humanColor}_won` ? 'Won' : 'Lost';
}
