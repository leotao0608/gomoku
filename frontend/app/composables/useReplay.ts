/**
 * The replay of a finished game, without any HTML (like useGame.ts): which position is shown, the
 * win-rate curve, and what the AI thinks about your moves.
 *
 * Talks to the backend (backend/src/game/game.controller.ts):
 *   GET /api/game/:id/replay              every stone, with the AI's estimate q
 *   GET /api/game/:id/analysis/:moveNo    the AI's suggestions for one of your moves: slow (a search),
 *                                         so only asked for when you turn it on, one at a time
 */
import { computed, reactive, watch } from 'vue';
import { ApiError, callApi, errorText } from './api';
import { boardAfter, colorOf, isWon, lineThrough } from './useGame';
import type { Color, Hint, Move, OpponentKind, Status } from './useGame';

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

export function useReplay(deps: { fetch: typeof fetch }) {
  const state = reactive({
    replay: null as Replay | null, // null: no replay open
    step: 0, // how many stones are on the board
    loading: false,
    error: null as string | null, // opening the replay failed
    hints: false, // show the AI's suggestions and comments
    analyses: {} as Record<number, Analysis>, // the answers so far, by move number
    hintError: null as string | null,
  });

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
    state.replay = null;
    state.error = null;
    state.hints = false;
  }

  const total = computed(() => state.replay?.stones.length ?? 0);

  /** Show the position after `step` moves. */
  function go(step: number): void {
    state.step = Math.min(Math.max(Math.round(step), 0), total.value);
  }

  // ---------- the position on the board ----------

  const moves = computed<Move[]>(() => (state.replay?.stones ?? []).slice(0, state.step).map((s) => s.move));
  const board = computed(() => boardAfter(moves.value));
  const lastMove = computed<Move | null>(() => moves.value.at(-1) ?? null);

  const winningLine = computed<Move[]>(() => {
    const atTheEnd = state.replay && state.step === total.value && isWon(state.replay.status);
    return atTheEnd && lastMove.value ? lineThrough(board.value, ...lastMove.value) : [];
  });

  // ---------- the win-rate curve ----------

  /** After each move of the AI (its estimate, turned around), and the result at the end. */
  const curve = computed<RatePoint[]>(() => {
    const r = state.replay;
    if (!r) return [];
    const points = r.stones.flatMap(({ q }, i) => (q === null ? [] : [{ moveNo: i + 1, rate: (1 - q) / 2 }]));
    if (points.length === 0) return []; // easy: that AI doesn't estimate anything
    if (r.status !== 'playing') {
      const rate = r.status === 'tie' ? 0.5 : r.status === `${r.humanColor}_won` ? 1 : 0;
      if (points.at(-1)!.moveNo === total.value) points.pop();
      points.push({ moveNo: total.value, rate });
    }
    return points;
  });

  /** The newest point at or before the shown position. */
  const currentPoint = computed(() => curve.value.findLast((p) => p.moveNo <= state.step) ?? null);

  // ---------- what the AI thinks ----------

  const isYours = (moveNo: number): boolean =>
    moveNo >= 1 && moveNo <= total.value && colorOf(moveNo - 1) === state.replay?.humanColor;

  /**
   * Which of your moves the AI talks about: the one just played, or (after a move of the AI) the one
   * you are about to play. null at the end of a game the AI won.
   */
  const subject = computed<number | null>(
    () => [state.step, state.step + 1].find((moveNo) => state.replay && isYours(moveNo)) ?? null,
  );
  const alreadyPlayed = computed(() => subject.value === state.step);
  const analysis = computed(() => (state.hints && subject.value ? (state.analyses[subject.value] ?? null) : null));
  const analyzing = computed(() => state.hints && !!subject.value && !analysis.value && !state.hintError);

  let timer: ReturnType<typeof setTimeout> | undefined;
  let asking = false;

  watch([() => state.hints, subject, () => state.replay], () => {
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
        const { gameId } = state.replay;
        const moveNo = subject.value!;
        const answer = await callApi<Analysis>(deps.fetch, 'GET', `${gameId}/analysis/${moveNo}`);
        if (state.replay?.gameId === gameId) state.analyses[moveNo] = answer; // still the same replay?
      }
    } catch (e) {
      state.hintError = errorText(e);
    } finally {
      asking = false;
    }
  }

  function retry(): void {
    state.hintError = null;
    void ask();
  }

  return {
    state,
    total,
    moves,
    board,
    lastMove,
    winningLine,
    curve,
    currentPoint,
    subject,
    alreadyPlayed,
    analysis,
    analyzing,
    open,
    close,
    go,
    retry,
  };
}
