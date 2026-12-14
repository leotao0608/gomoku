/**
 * Everything the page knows about the game, and every way to change it, without any HTML.
 * A "composable" is Vue's name for this: a function that returns reactive state + actions. The
 * components (SetupPanel, GameBoard, GameStatus) only draw this state and call these actions, and the
 * tests (tests/useGame.spec.ts) can check the logic without a browser.
 *
 * Talks to the backend (backend/src/game/game.controller.ts):
 *   POST /api/game/create {humanColor, opponent}   POST /api/game/move {gameId, row, col}
 *   GET  /api/game/:id                              errors: {statusCode, message, error}
 */
import { computed, reactive } from 'vue';

export const SIZE = 15;
export type Color = 'black' | 'white';
/** easy: MinMax in the backend; medium / hard: network + MCTS, 400 / 1600 simulations per move */
export type OpponentKind = 'easy' | 'medium' | 'hard';
export type Status = 'playing' | 'black_won' | 'white_won' | 'tie';
export type Move = [row: number, col: number];

export interface AiMove {
  move: Move;
  book?: boolean;
  forced?: boolean;
  q?: number | null; // medium / hard only: its expected result after the move, -1 (lost) .. +1 (won)
  seconds?: number;
}

/** What the backend answers to every request. */
export interface GameView {
  gameId: string;
  humanColor: Color;
  aiColor: Color;
  opponent: OpponentKind;
  moves: Move[];
  board: number[][]; // 0 empty, 1 Black, 2 White; board[row][col]
  status: Status;
  toMove: Color | null;
  yourMove: Move | null;
  aiMove: AiMove | null;
}

/** The little bit of the game kept in the browser, so a page reload can continue it. */
interface Saved {
  gameId: string;
  q: number | null; // the last win estimate: GET /api/game/:id doesn't repeat it
}

export const STORAGE_KEY = 'gomoku.game';

/** Things the composable needs from the outside world; the tests pass fakes (dependency injection). */
export interface Deps {
  fetch: typeof fetch;
  storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null; // null on the server (SSR)
}

class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/** "AI is thinking" shows after this long (ms) */
export const SLOW_MS = 250;

export function useGame(deps: Deps) {
  const state = reactive({
    game: null as GameView | null,
    lastAi: null as AiMove | null, // the AI's most recent answer (for "AI played H8, book move")
    q: null as number | null, // the last q the network AI gave (after every move of medium / hard)
    pending: null as Move | null, // your stone, shown before the server has answered
    thinking: false, // waiting for the server (and the AI)
    slow: false, // thinking for longer than SLOW_MS: the page shows it (animated dots)
    loading: true, // looking for a saved game after a page load
    error: null as string | null,
  });

  // ---------- waiting ----------

  // Only show "thinking" when it lasts: the easy AI answers in a few ms, and dots that appear and
  // vanish on every move would flicker.
  let slowTimer: ReturnType<typeof setTimeout> | undefined;
  function setThinking(on: boolean): void {
    state.thinking = on;
    clearTimeout(slowTimer);
    state.slow = false;
    if (on) slowTimer = setTimeout(() => (state.slow = true), SLOW_MS);
  }

  // ---------- talking to the backend ----------

  async function call(method: 'GET' | 'POST', path: string, body?: object): Promise<GameView> {
    let res: Response;
    try {
      res = await deps.fetch(`/api/game/${path}`, {
        method,
        headers: body ? { 'Content-Type': 'application/json' } : undefined,
        body: body ? JSON.stringify(body) : undefined,
      });
    } catch {
      throw new ApiError(0, "Can't reach the server. Check your connection and try again.");
    }
    const data: unknown = await res.json().catch(() => null);
    if (!res.ok) {
      // the backend's errors look like {statusCode, message, error}; validation errors have a list
      const m = (data as { message?: unknown } | null)?.message;
      const message = Array.isArray(m) ? m.join('; ') : typeof m === 'string' ? m : `HTTP ${res.status}`;
      throw new ApiError(res.status, message);
    }
    return data as GameView;
  }

  function save(): void {
    if (!state.game) return deps.storage?.removeItem(STORAGE_KEY);
    const saved: Saved = { gameId: state.game.gameId, q: state.q };
    deps.storage?.setItem(STORAGE_KEY, JSON.stringify(saved));
  }

  function show(game: GameView): void {
    state.game = game;
    if (game.aiMove) {
      state.lastAi = game.aiMove;
      if (typeof game.aiMove.q === 'number') state.q = game.aiMove.q;
    }
    save();
  }

  function forget(message: string | null): void {
    state.game = null;
    state.lastAi = null;
    state.q = null;
    state.error = message;
    save();
  }

  // ---------- actions ----------

  /** After a page load: continue the saved game, if the server still has it. */
  async function resume(): Promise<void> {
    state.loading = true;
    try {
      const raw = deps.storage?.getItem(STORAGE_KEY);
      if (!raw) return;
      let saved: Saved;
      try {
        saved = JSON.parse(raw) as Saved;
      } catch {
        return forget(null); // not ours / damaged: start fresh
      }
      try {
        state.q = typeof saved.q === 'number' ? saved.q : null;
        show(await call('GET', encodeURIComponent(saved.gameId)));
        const moves = state.game!.moves;
        const last = moves.at(-1);
        if (last && colorOf(moves.length - 1) === state.game!.aiColor) {
          state.lastAi = { move: last }; // so "AI played ..." has something to show
        }
      } catch (e) {
        const status = e instanceof ApiError ? e.status : 0;
        // 404: the server forgot it (2 h idle, or it restarted); 400: the saved id is not a game id
        if (status === 404 || status === 400) forget('Your last game has expired. Start a new one.');
        else state.error = errorText(e); // server down: keep the id, a reload may work later
      }
    } finally {
      state.loading = false;
    }
  }

  async function newGame(humanColor: Color, opponent: OpponentKind): Promise<void> {
    if (state.thinking) return;
    setThinking(true);
    state.error = null;
    state.q = null;
    state.lastAi = null;
    try {
      show(await call('POST', 'create', { humanColor, opponent }));
    } catch (e) {
      state.error = errorText(e);
    } finally {
      setThinking(false);
    }
  }

  /** Your move at (row, col). Ignored if it isn't allowed right now (the board shouldn't offer it). */
  async function play(row: number, col: number): Promise<void> {
    if (!canPlay(row, col)) return;
    const game = state.game!;
    state.error = null;
    state.pending = [row, col]; // optimistic: your stone shows at once
    setThinking(true);
    try {
      show(await call('POST', 'move', { gameId: game.gameId, row, col }));
    } catch (e) {
      const status = e instanceof ApiError ? e.status : 0;
      if (status === 404) return forget('This game has expired. Start a new one.');
      state.error = errorText(e); // 503: the server took the move back, and so do we
    } finally {
      state.pending = null;
      setThinking(false);
    }
  }

  /** After a game: a new one against the same opponent, with the same color or (swap) the other one. */
  async function playAgain(swap: boolean): Promise<void> {
    const g = state.game;
    if (!g) return;
    await newGame(swap ? g.aiColor : g.humanColor, g.opponent);
  }

  /** Back to the start screen (the game stays on the server until it expires). */
  function leave(): void {
    forget(null);
  }

  // ---------- what the components read ----------

  const myTurn = computed(
    () => !!state.game && state.game.status === 'playing' && state.game.toMove === state.game.humanColor,
  );

  function canPlay(row: number, col: number): boolean {
    return myTurn.value && !state.thinking && state.game!.board[row]?.[col] === 0;
  }

  /** The board to draw: the server's, plus your not-yet-confirmed stone. */
  const board = computed<number[][] | null>(() => {
    if (!state.game) return null;
    const grid = state.game.board.map((row) => [...row]);
    const [r, c] = state.pending ?? [-1, -1];
    if (grid[r]) grid[r][c] = state.game.humanColor === 'black' ? 1 : 2;
    return grid;
  });

  /** Every stone in the order played, your pending one included (for the move numbers). */
  const moves = computed<Move[]>(() => {
    const played = state.game?.moves ?? [];
    return state.pending ? [...played, state.pending] : played;
  });

  const lastMove = computed<Move | null>(() => {
    if (state.pending) return state.pending;
    const moves = state.game?.moves ?? [];
    return moves.at(-1) ?? null;
  });

  /** The five (or more) stones that ended the game, to highlight them. */
  const winningLine = computed<Move[]>(() => {
    const g = state.game;
    if (!g || (g.status !== 'black_won' && g.status !== 'white_won')) return [];
    const last = g.moves.at(-1);
    if (!last) return [];
    const [r, c] = last;
    return lineThrough(g.board, r, c);
  });

  /**
   * Your chances, 0..1, from the network AI's last estimate q (its expected result, -1..+1):
   * the AI's chances are (q + 1) / 2, yours are 1 minus that = (1 - q) / 2. A draw counts as half a win.
   * null: no estimate yet (the easy AI never gives one; book and forced moves give none either).
   */
  const humanWinRate = computed<number | null>(() => {
    const g = state.game;
    if (!g) return null;
    if (g.status === 'tie') return 0.5;
    if (g.status !== 'playing') return g.status === `${g.humanColor}_won` ? 1 : 0;
    return state.q === null ? null : (1 - state.q) / 2;
  });

  return {
    state,
    myTurn,
    board,
    moves,
    lastMove,
    winningLine,
    humanWinRate,
    canPlay,
    resume,
    newGame,
    playAgain,
    play,
    leave,
  };
}

// ---------- small helpers, exported for the components and tests ----------

/** Who played move number i (0-based): Black plays the even ones. */
export const colorOf = (i: number): Color => (i % 2 === 0 ? 'black' : 'white');

/** Board notation for a point: columns A-O from the left, rows 15..1 from the top (like a Go board). */
export function pointName([row, col]: Move): string {
  return `${String.fromCharCode(65 + col)}${SIZE - row}`;
}

/** The stones in a row of 5+ through (row, col), or [] if there is none. */
export function lineThrough(board: number[][], row: number, col: number): Move[] {
  const stone = board[row]?.[col];
  if (!stone) return [];
  const directions: Move[] = [
    [0, 1],
    [1, 0],
    [1, 1],
    [1, -1],
  ];
  for (const [dr, dc] of directions) {
    const line: Move[] = [[row, col]];
    for (const sign of [1, -1]) {
      let r = row + sign * dr;
      let c = col + sign * dc;
      while (board[r]?.[c] === stone) {
        line.push([r, c]);
        r += sign * dr;
        c += sign * dc;
      }
    }
    if (line.length >= 5) return line;
  }
  return [];
}

function errorText(e: unknown): string {
  if (e instanceof ApiError) {
    if (e.status === 409) return 'Wait for the AI to finish its move.';
    return e.message;
  }
  return 'Something went wrong. Please try again.';
}
