/**
 * Everything the page knows about the game, and every way to change it, without any HTML.
 * A "composable" is Vue's name for this: a function that returns reactive state + actions. The
 * components (SetupPanel, GameBoard, GameStatus) only draw this state and call these actions, and the
 * tests (tests/useGame.spec.ts) can check the logic without a browser.
 *
 * Talks to the backend (backend/src/game/game.controller.ts):
 *   POST /api/game/create {humanColor, opponent}   POST /api/game/move {gameId, row, col}
 *   POST /api/game/undo {gameId}                   POST /api/game/hint {gameId}
 *   POST /api/game/exit {gameId}
 *   GET  /api/game/:id                             GET  /api/game/:id/replay (useReplay.ts)
 * Errors: {statusCode, message, error}
 */
import { computed, reactive } from 'vue';
import { ApiError, callApi, errorText } from './api';
import type { Replay } from './useReplay';

export const SIZE = 15;
export type Color = 'black' | 'white';
/** easy: MinMax in the backend; medium / hard: network + MCTS, 400 / 1600 simulations per move, hard with a stronger network */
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

/** A move the AI suggests to you, and your win rate (0..1) if you play it. */
export interface Suggestion {
  move: Move;
  rate: number;
}

/** What POST /api/game/hint answers. */
export interface Hint {
  moveNo: number; // the move of yours this is about
  suggestions: Suggestion[]; // best first: three, or one if there is no real choice
}

/** What the network AI expected after one of its moves. */
export interface Estimate {
  stones: number; // how many stones were on the board then
  q: number; // see AiMove
}

/** The little bit of the game kept in the browser, so a page reload can continue it. */
interface Saved {
  gameId: string;
  estimates: Estimate[]; // GET /api/game/:id doesn't repeat them
}

export const STORAGE_KEY = 'gomoku.game';

/** Things the composable needs from the outside world; the tests pass fakes (dependency injection). */
export interface Deps {
  fetch: typeof fetch;
  storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null; // null on the server (SSR)
}

/** "AI is thinking" shows after this long (ms) */
export const SLOW_MS = 250;

export function useGame(deps: Deps) {
  const state = reactive({
    game: null as GameView | null,
    lastAi: null as AiMove | null, // the AI's most recent answer (for "AI played H8, book move")
    estimates: [] as Estimate[], // of this game, the newest one last. All of them: an undo goes back to an older one
    pending: null as Move | null, // your stone, shown before the server has answered
    thinking: false, // waiting for the server (and the AI)
    hint: null as Hint | null, // the AI's suggestions for your next move, once you asked for them
    hinting: false, // waiting for them
    undoing: false, // waiting for the server to take a move back
    exiting: false, // waiting for the server to delete the game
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

  const call = <T = GameView>(method: 'GET' | 'POST', path: string, body?: object) =>
    callApi<T>(deps.fetch, method, path, body);

  function save(): void {
    if (!state.game) return deps.storage?.removeItem(STORAGE_KEY);
    const saved: Saved = { gameId: state.game.gameId, estimates: state.estimates };
    deps.storage?.setItem(STORAGE_KEY, JSON.stringify(saved));
  }

  function show(game: GameView): void {
    state.game = game;
    state.hint = null; // it was about the position before
    const stones = game.moves.length;
    state.estimates = state.estimates.filter((e) => e.stones <= stones); // an undo took the others back
    if (game.aiMove) {
      state.lastAi = game.aiMove;
      if (typeof game.aiMove.q === 'number') state.estimates.push({ stones, q: game.aiMove.q });
    }
    save();
  }

  /** After a reload or an undo the server doesn't repeat the AI's last move, but its stone is on the board. */
  function findLastAi(): void {
    const { moves, aiColor } = state.game!;
    const last = moves.at(-1);
    state.lastAi = last && colorOf(moves.length - 1) === aiColor ? { move: last } : null;
  }

  // Counts up whenever you leave a game. An answer that was asked for before that comes too late.
  let visit = 0;

  function forget(message: string | null): void {
    visit++;
    state.game = null;
    state.hint = null;
    state.lastAi = null;
    state.estimates = [];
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
        state.estimates = saved.estimates ?? []; // not there: saved by an older version of this page
        show(await call('GET', encodeURIComponent(saved.gameId)));
        findLastAi();
      } catch (e) {
        const status = e instanceof ApiError ? e.status : 0;
        // 404: the server doesn't have it (without a database it forgets games after 2 idle hours or a
        // restart); 400: the saved id is not a game id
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
    state.estimates = [];
    state.lastAi = null;
    const asked = visit;
    try {
      const game = await call('POST', 'create', { humanColor, opponent });
      if (asked === visit) show(game);
    } catch (e) {
      state.error = errorText(e);
    } finally {
      setThinking(false);
    }
  }

  /** From "My games": go on with a game that isn't finished. */
  async function continueGame(gameId: string): Promise<void> {
    if (state.thinking) return;
    setThinking(true);
    state.error = null;
    try {
      const path = encodeURIComponent(gameId);
      // the game itself doesn't say what the AI expected after its moves, the replay does
      const asked = visit;
      const [game, { stones }] = await Promise.all([call('GET', path), call<Replay>('GET', `${path}/replay`)]);
      if (asked !== visit) return;
      state.estimates = stones.flatMap(({ q }, i) => (q === null ? [] : [{ stones: i + 1, q }]));
      show(game);
      findLastAi();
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
    const asked = visit;
    try {
      const answer = await call('POST', 'move', { gameId: game.gameId, row, col });
      if (asked === visit) show(answer);
    } catch (e) {
      if (asked !== visit) return;
      const status = e instanceof ApiError ? e.status : 0;
      if (status === 404) return forget('This game has expired. Start a new one.');
      state.error = errorText(e); // 503: the server took the move back, and so do we
    } finally {
      state.pending = null;
      setThinking(false);
    }
  }

  /** Take back your last move and the AI's answer to it. */
  async function undo(): Promise<void> {
    if (!canUndo.value) return;
    const { gameId } = state.game!;
    state.undoing = true;
    state.error = null;
    try {
      const game = await call('POST', 'undo', { gameId });
      if (state.game?.gameId !== gameId) return; // you left the game meanwhile
      show(game);
      findLastAi();
    } catch (e) {
      const status = e instanceof ApiError ? e.status : 0;
      if (status === 404) forget('This game has expired. Start a new one.');
      else state.error = errorText(e);
    } finally {
      state.undoing = false;
    }
  }

  /** Ask the AI for its best moves for you. They stay until you play. */
  async function askHint(): Promise<void> {
    if (!ready.value || state.hint) return;
    const { gameId } = state.game!;
    state.hinting = true;
    state.error = null;
    try {
      const hint = await call<Hint>('POST', 'hint', { gameId });
      if (state.game?.gameId === gameId) state.hint = hint; // not if you left the game meanwhile
    } catch (e) {
      const status = e instanceof ApiError ? e.status : 0;
      if (status === 404) forget('This game has expired. Start a new one.');
      else state.error = errorText(e);
    } finally {
      state.hinting = false;
    }
  }

  /** After a game: a new one against the same opponent, with the same color. */
  async function playAgain(): Promise<void> {
    const g = state.game;
    if (!g) return;
    await newGame(g.humanColor, g.opponent);
  }

  /** Back to the start screen. The game stays on the server: see "My games". */
  function leave(): void {
    forget(null);
  }

  /** Exit Game: back to the start screen. An unfinished game is deleted, a finished one stays in "My games". */
  async function exit(): Promise<void> {
    if (!canExit.value) return;
    const { gameId, status } = state.game!;
    if (status !== 'playing') return leave();
    state.exiting = true;
    state.error = null;
    try {
      await call('POST', 'exit', { gameId });
      if (state.game?.gameId === gameId) leave();
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) leave(); // the server doesn't have it any more: fine
      else state.error = errorText(e);
    } finally {
      state.exiting = false;
    }
  }

  // ---------- what the components read ----------

  const myTurn = computed(
    () => !!state.game && state.game.status === 'playing' && state.game.toMove === state.game.humanColor,
  );

  /** Nothing is running: no move, suggestions, undo or exit. */
  const idle = computed(() => !state.thinking && !state.hinting && !state.undoing && !state.exiting);

  /** May you play now? Not while the AI is looking for suggestions: they would come too late. */
  const ready = computed(() => myTurn.value && idle.value);

  const canExit = computed(() => !!state.game && idle.value);

  /** Is there a move of yours to take back? On your turn, with at least your stone and the AI's answer. */
  const canUndo = computed(() => ready.value && state.game!.moves.length >= 2);

  function canPlay(row: number, col: number): boolean {
    return ready.value && state.game!.board[row]?.[col] === 0;
  }

  /** The suggested points to mark on the board, best first. */
  const suggestedMoves = computed<Move[]>(() =>
    state.hint && !state.pending ? state.hint.suggestions.map((s) => s.move) : [],
  );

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
    const last = g?.moves.at(-1);
    return g && last && isWon(g.status) ? lineThrough(g.board, ...last) : [];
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
    const last = state.estimates.at(-1);
    return last ? (1 - last.q) / 2 : null;
  });

  return {
    state,
    myTurn,
    ready,
    canUndo,
    canExit,
    suggestedMoves,
    board,
    moves,
    lastMove,
    winningLine,
    humanWinRate,
    canPlay,
    resume,
    newGame,
    playAgain,
    continueGame,
    play,
    undo,
    askHint,
    leave,
    exit,
  };
}

// ---------- small helpers, exported for the components and tests ----------

/** Who played move number i (0-based): Black plays the even ones. */
export const colorOf = (i: number): Color => (i % 2 === 0 ? 'black' : 'white');

export const isWon = (status: Status): boolean => status === 'black_won' || status === 'white_won';

/** How the game went for you. */
export function outcome({ status, humanColor }: { status: Status; humanColor: Color }): 'playing' | 'won' | 'lost' | 'draw' {
  if (status === 'playing') return 'playing';
  if (status === 'tie') return 'draw';
  return status === `${humanColor}_won` ? 'won' : 'lost';
}

/** The same in words, for a game that is over. */
export function outcomeText(game: { status: Status; humanColor: Color }): string {
  const result = outcome(game);
  if (result === 'won') return 'You won! 🎉';
  return result === 'lost' ? 'You lost' : 'Draw: the board is full';
}

/** The board after these moves (Black's first move first): board[row][col], 0 empty, 1 Black, 2 White. */
export function boardAfter(moves: Move[]): number[][] {
  const board = Array.from({ length: SIZE }, () => Array<number>(SIZE).fill(0));
  moves.forEach(([r, c], i) => (board[r]![c] = i % 2 === 0 ? 1 : 2));
  return board;
}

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
