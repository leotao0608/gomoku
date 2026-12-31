/**
 * The replay of a finished game, without any HTML (like useGame.ts): which position is shown, the
 * win-rate curve, what the AI thinks about your moves, and the explore mode (useTryout.ts).
 *
 * Talks to the backend (backend/src/game/game.controller.ts):
 *   GET /api/game/:id/replay              every stone, with the AI's estimate q
 *   GET /api/game/:id/analysis/:moveNo    the AI's suggestions for one of your moves: slow (a search),
 *                                         so only asked for when you turn it on, one at a time
 */
import { computed, reactive, watch } from 'vue';
import { ApiError, callApi, errorText } from './api';
import { boardAfter, colorOf, lineThrough, SIZE } from './useGame';
import type { Color, Hint, Move, OpponentKind, Status } from './useGame';
import { useTryout } from './useTryout';

export interface ReplayStone {
  move: Move;
  q: number | null; // the AI's expected result after its move, -1 .. +1; null for your stones and for easy
  thinkMs: number | null;
}

/** What GET /api/game/:id/replay answers. */
export interface Replay {
  gameId: string;
  humanColor: Color;
  opponent: OpponentKind;
  status: Status;
  stones: ReplayStone[];
}

export type Verdict = 'win' | 'best' | 'good' | 'inaccurate' | 'mistake' | 'missed_win' | 'lost';

/** What GET /api/game/:id/analysis/:moveNo answers. */
export interface Analysis extends Hint {
  playedRate: number; // your win rate (0..1) with the move you really played
  verdict: Verdict;
}

/** One point of the win-rate curve: your win rate (0..1) after move `moveNo`. */
export interface RatePoint {
  moveNo: number;
  rate: number;
}

/** Wait this long (ms) on a position before asking the AI: dragging the slider must not start searches */
export const SETTLE_MS = 300;
/** "It's not your turn." stays on the board this long (ms) */
export const NOTICE_MS = 2000;

export function useReplay(deps: { fetch: typeof fetch }) {
  const state = reactive({
    replay: null as Replay | null, // null: no replay open
    step: 0, // how many stones are on the board, real and tried ones
    loading: false,
    error: null as string | null, // opening the replay failed
    hints: false, // show the AI's suggestions and comments
    analyses: {} as Record<number, Analysis>, // the answers so far, by move number
    hintError: null as string | null,
    notYourTurn: false, // you clicked on the board, but it's the AI's turn there: a short message
  });
  const tryout = useTryout(deps);

  // ---------- opening and moving around ----------

  /** Open the replay of this game, at its last position. */
  async function open(gameId: string): Promise<void> {
    if (state.loading) return;
    state.loading = true;
    state.error = null;
    try {
      const replay = await callApi<Replay>(deps.fetch, 'GET', `${encodeURIComponent(gameId)}/replay`);
      state.analyses = {};
      state.hintError = null;
      tryout.quit();
      state.replay = replay;
      state.step = replay.stones.length;
    } catch (e) {
      const notSaved = e instanceof ApiError && e.status === 404;
      state.error = notSaved ? "This game wasn't saved, so it can't be replayed." : errorText(e);
    } finally {
      state.loading = false;
    }
  }

  function close(): void {
    tryout.quit();
    state.replay = null;
    state.error = null;
    state.hints = false;
    state.notYourTurn = false;
  }

  const played = computed(() => state.replay?.stones.length ?? 0); // the moves of the real game
  /** Where the slider ends. In explore mode: the real moves before it, then the tried ones. */
  const total = computed(() => (tryout.state.start === null ? played.value : tryout.state.start + tryout.state.moves.length));

  /** Show the position after `step` moves. In explore mode not before the position where it started: quit first. */
  function go(step: number): void {
    state.step = Math.min(Math.max(Math.round(step), tryout.state.start ?? 0), total.value);
  }

  // ---------- the position on the board ----------

  /** How many of the stones on the board are tried ones. */
  const triedShown = computed(() => state.step - (tryout.state.start ?? state.step));
  const moves = computed<Move[]>(() => [
    ...(state.replay?.stones ?? []).slice(0, state.step - triedShown.value).map((s) => s.move),
    ...tryout.state.moves.slice(0, triedShown.value).map((m) => m.move),
  ]);
  const board = computed(() => boardAfter(moves.value));
  const lastMove = computed<Move | null>(() => moves.value.at(-1) ?? null);

  const winningLine = computed<Move[]>(() => (lastMove.value ? lineThrough(board.value, ...lastMove.value) : []));
  const over = computed(() => winningLine.value.length > 0 || moves.value.length === SIZE * SIZE);

  // ---------- trying other moves ----------

  /** The tried stone that was played last on the shown board; null: only real moves there. */
  const lastTried = computed(() => tryout.state.moves[triedShown.value - 1] ?? null);
  const yourTurn = computed(() => !!state.replay && !over.value && colorOf(moves.value.length) === state.replay.humanColor);

  /**
   * You put a stone on this empty point. The first one starts the explore mode; after going back, it replaces
   * the tried moves after the shown position.
   */
  async function tryMove(row: number, col: number): Promise<void> {
    if (!state.replay || over.value) return;
    if (!yourTurn.value) return showNotice();
    const before = state.step;
    const answer = tryout.play(state.replay.gameId, tryout.state.start ?? before, triedShown.value, [row, col], searching);
    state.step = before + 1; // your stone
    const how = await answer;
    if (how === 'replaced') return;
    if (state.step !== before + 1) go(state.step); // you have gone back while the AI was thinking: stay there
    else state.step = how === 'answered' ? total.value : before;
  }

  /** Back to the real game, where you left it. */
  function quitTry(): void {
    const { start } = tryout.state;
    tryout.quit();
    if (start !== null) state.step = start;
  }

  let noticeTimer: ReturnType<typeof setTimeout> | undefined;
  function showNotice(): void {
    clearTimeout(noticeTimer);
    state.notYourTurn = true;
    noticeTimer = setTimeout(() => (state.notYourTurn = false), NOTICE_MS);
  }
  watch(
    () => state.step,
    () => (state.notYourTurn = false), // it was about another position
    { flush: 'sync' }, // at once, so that it can't take away a newer one
  );

  // ---------- the win-rate curve ----------

  /** After each move of the AI (its estimate, turned around), and the result at the end. */
  const curve = computed<RatePoint[]>(() => {
    const r = state.replay;
    if (!r) return [];
    const points = r.stones.flatMap(({ q }, i) => (q === null ? [] : [{ moveNo: i + 1, rate: (1 - q) / 2 }]));
    if (points.length === 0) return []; // easy: that AI doesn't estimate anything
    if (r.status !== 'playing') {
      const rate = r.status === 'tie' ? 0.5 : r.status === `${r.humanColor}_won` ? 1 : 0;
      if (points.at(-1)!.moveNo === played.value) points.pop();
      points.push({ moveNo: played.value, rate });
    }
    return points;
  });

  /** The same for the tried moves: a second curve that leaves the first one where the explore mode started. */
  const triedCurve = computed<RatePoint[]>(() => {
    const start = tryout.state.start ?? 0;
    return tryout.state.moves.flatMap(({ rate }, i) => (rate === null ? [] : [{ moveNo: start + i + 1, rate }]));
  });

  /** The newest point at or before the shown position. */
  const currentPoint = computed(() => {
    const before = (p: RatePoint) => p.moveNo <= state.step;
    const real = (p: RatePoint) => p.moveNo <= state.step - triedShown.value;
    return triedCurve.value.findLast(before) ?? curve.value.findLast(real) ?? null;
  });

  // ---------- what the AI thinks ----------

  const isYours = (moveNo: number): boolean =>
    moveNo >= 1 && moveNo <= played.value && colorOf(moveNo - 1) === state.replay?.humanColor;

  /**
   * Which of your moves the AI talks about: the one just played, or (after a move of the AI) the one
   * you are about to play. null at the end of a game the AI won, and among tried moves (see below).
   */
  const subject = computed<number | null>(() => {
    if (triedShown.value) return null;
    return [state.step, state.step + 1].find((moveNo) => state.replay && isYours(moveNo)) ?? null;
  });
  const alreadyPlayed = computed(() => subject.value === state.step);
  const analysis = computed(() => (state.hints && subject.value ? (state.analyses[subject.value] ?? null) : null));
  /** Among tried moves it suggests your next one. */
  const wantsTryHint = computed(() => !!lastTried.value && yourTurn.value);
  const tryHint = computed(() => (state.hints && wantsTryHint.value ? lastTried.value!.hint : null));
  const analyzing = computed(() => {
    const missing = wantsTryHint.value ? !tryHint.value : !!subject.value && !analysis.value;
    return state.hints && missing && !state.hintError;
  });
  const suggestedMoves = computed<Move[]>(() => (tryHint.value ?? analysis.value)?.suggestions.map((s) => s.move) ?? []);

  let timer: ReturnType<typeof setTimeout> | undefined;
  let asking = false;
  let searching: Promise<unknown> = Promise.resolve(); // done as soon as the AI isn't working on a suggestion

  watch([() => state.hints, subject, lastTried, () => state.replay], () => {
    clearTimeout(timer);
    state.hintError = null;
    if (analyzing.value) timer = setTimeout(() => void ask(), SETTLE_MS);
  });

  /** Ask about the shown move. When the answer is there, go on with the move that is shown by then. */
  async function ask(): Promise<void> {
    if (asking) return;
    asking = true;
    try {
      while (state.replay && analyzing.value) {
        const work = lastTried.value ? tryout.askHint(state.replay.gameId, lastTried.value) : analyze(state.replay.gameId);
        searching = work.catch(() => {});
        await work;
      }
    } catch (e) {
      state.hintError = errorText(e);
    } finally {
      asking = false;
    }
  }

  async function analyze(gameId: string): Promise<void> {
    const moveNo = subject.value!;
    const answer = await callApi<Analysis>(deps.fetch, 'GET', `${gameId}/analysis/${moveNo}`);
    if (state.replay?.gameId === gameId) state.analyses[moveNo] = answer; // still the same replay?
  }

  function retry(): void {
    state.hintError = null;
    void ask();
  }

  return {
    state,
    tryout: tryout.state,
    total,
    moves,
    board,
    lastMove,
    winningLine,
    over,
    yourTurn,
    lastTried,
    curve,
    triedCurve,
    currentPoint,
    subject,
    alreadyPlayed,
    analysis,
    tryHint,
    analyzing,
    suggestedMoves,
    open,
    close,
    go,
    tryMove,
    quitTry,
    retry,
  };
}
