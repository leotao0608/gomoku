/**
 * Tests for the replay's logic (app/composables/useReplay.ts), with a fake backend.
 * Run: npm test
 */
import { nextTick } from 'vue';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SETTLE_MS, useReplay } from '../app/composables/useReplay';
import type { Analysis, Replay, ReplayStone } from '../app/composables/useReplay';

const stone = (row: number, col: number, q: number | null = null): ReplayStone => ({
  move: [row, col],
  q,
  thinkMs: q === null ? null : 400,
});

/** You are Black and win with move 9: a row of five on row 7. */
const WON: Replay = {
  gameId: 'game-1',
  humanColor: 'black',
  opponent: 'medium',
  status: 'black_won',
  stones: [
    stone(7, 3),
    stone(0, 0, 0.2),
    stone(7, 4),
    stone(0, 2, 0),
    stone(7, 5),
    stone(0, 4, -0.5),
    stone(7, 6),
    stone(0, 6, -0.9),
    stone(7, 7),
  ],
};
/** You are White and lose: the AI plays the odd moves, the last one too. */
const LOST: Replay = {
  gameId: 'game-2',
  humanColor: 'white',
  opponent: 'hard',
  status: 'black_won',
  stones: [stone(7, 7, 0), stone(0, 0), stone(7, 8, 1)],
};

const about = (moveNo: number): Analysis => ({
  moveNo,
  suggestions: [{ move: [5, moveNo], rate: 0.6 }],
  playedRate: 0.4,
  verdict: 'mistake',
});

describe('useReplay', () => {
  let r: ReturnType<typeof useReplay>;
  let urls: string[];
  let replay: [number, unknown];
  let onAnalysis: (moveNo: number) => Promise<[number, unknown]>;

  beforeEach(() => {
    vi.useFakeTimers();
    urls = [];
    replay = [200, WON];
    onAnalysis = (moveNo) => Promise.resolve([200, about(moveNo)]);
    r = useReplay({
      fetch: async (input) => {
        const url = String(input);
        urls.push(url);
        const [status, body] = url.endsWith('/replay') ? replay : await onAnalysis(Number(url.split('/').at(-1)));
        return new Response(JSON.stringify(body), { status });
      },
    });
  });
  afterEach(() => vi.useRealTimers());

  const open = async (game: Replay) => {
    replay = [200, game];
    await r.open(game.gameId);
  };
  const analysisUrls = () => urls.filter((u) => u.includes('/analysis/'));
  const settle = () => vi.advanceTimersByTimeAsync(SETTLE_MS);

  // ---------- positions ----------

  it('opens at the end of the game, with the winning five', async () => {
    await open(WON);
    expect(urls).toEqual(['/api/game/game-1/replay']);
    expect([r.state.step, r.total.value]).toEqual([9, 9]);
    expect(r.winningLine.value).toHaveLength(5);
  });

  it('shows the board after any number of moves, and stays inside the game', async () => {
    await open(WON);
    r.go(2);
    expect(r.board.value.flat().filter((s) => s !== 0)).toHaveLength(2);
    expect([r.board.value[7]![3], r.board.value[0]![0]]).toEqual([1, 2]);
    expect(r.lastMove.value).toEqual([0, 0]);
    expect(r.winningLine.value).toEqual([]);
    r.go(-1);
    expect([r.state.step, r.lastMove.value]).toEqual([0, null]);
    r.go(100);
    expect(r.state.step).toBe(9);
  });

  it('a game that was not saved (404) -> a message, no replay', async () => {
    replay = [404, { message: 'No game with this id (it may have expired).' }];
    await r.open('game-1');
    expect(r.state.replay).toBeNull();
    expect(r.state.error).toMatch(/wasn't saved/);
  });

  // ---------- the curve ----------

  it('the curve: your win rate after each move of the AI, and the result', async () => {
    await open(WON);
    const points = r.curve.value.map((p) => [p.moveNo, Math.round(p.rate * 100)]);
    expect(points).toEqual([[2, 40], [4, 50], [6, 75], [8, 95], [9, 100]]);
    r.go(5);
    expect(r.currentPoint.value?.moveNo).toBe(4);
    r.go(1);
    expect(r.currentPoint.value).toBeNull();
  });

  it('the curve ends at 0% when the AI wins; there is none against easy', async () => {
    await open(LOST);
    expect(r.curve.value).toEqual([{ moveNo: 1, rate: 0.5 }, { moveNo: 3, rate: 0 }]);
    await open({ ...WON, stones: WON.stones.map((s) => ({ ...s, q: null })) });
    expect(r.curve.value).toEqual([]);
  });

  // ---------- the AI's comments ----------

  it('talks about your last move, or after a move of the AI about your next one', async () => {
    await open(WON);
    const seen = [0, 1, 2, 3].map((step) => {
      r.go(step);
      return [r.subject.value, r.alreadyPlayed.value];
    });
    expect(seen).toEqual([[1, false], [1, true], [3, false], [3, true]]);
    await open(LOST); // you are White: nothing before the first move and after the last one
    const white = [0, 1, 2, 3].map((step) => {
      r.go(step);
      return r.subject.value;
    });
    expect(white).toEqual([null, 2, 2, null]);
  });

  it('asks the AI only when it is turned on, and only once per move', async () => {
    await open(WON);
    r.go(3);
    await settle();
    expect(analysisUrls()).toEqual([]);
    expect(r.analysis.value).toBeNull();

    r.state.hints = true;
    await nextTick();
    expect(r.analyzing.value).toBe(true);
    await settle();
    expect(r.analysis.value).toEqual(about(3));
    expect(r.analyzing.value).toBe(false);
    r.go(2); // the same move of yours, before it is played
    await settle();
    expect(r.analysis.value).toEqual(about(3));
    expect(analysisUrls()).toEqual(['/api/game/game-1/analysis/3']);

    r.state.hints = false;
    expect(r.analysis.value).toBeNull();
  });

  it('dragging the slider across the game starts one search, not one per move', async () => {
    await open(WON);
    r.state.hints = true;
    for (const step of [9, 7, 5, 3, 1]) {
      r.go(step);
      await vi.advanceTimersByTimeAsync(SETTLE_MS / 3);
    }
    await settle();
    expect(analysisUrls()).toEqual(['/api/game/game-1/analysis/1']);
  });

  it('moving on while the AI is searching: one request at a time, then the shown move', async () => {
    await open(WON);
    let finish!: () => void;
    onAnalysis = (moveNo) => new Promise((resolve) => (finish = () => resolve([200, about(moveNo)])));
    r.go(1);
    r.state.hints = true;
    await nextTick();
    await settle();
    r.go(3);
    await settle();
    r.go(5);
    await settle();
    expect(analysisUrls()).toHaveLength(1);
    onAnalysis = (moveNo) => Promise.resolve([200, about(moveNo)]);
    finish();
    await settle();
    expect(analysisUrls().map((u) => u.split('/').at(-1))).toEqual(['1', '5']); // 3 was skipped
    expect(r.analysis.value).toEqual(about(5));
  });

  it('an answer for a replay that was closed meanwhile is thrown away', async () => {
    await open(WON);
    let finish!: () => void;
    onAnalysis = (moveNo) => new Promise((resolve) => (finish = () => resolve([200, about(moveNo)])));
    r.go(1);
    r.state.hints = true;
    await nextTick();
    await settle();
    r.close();
    await open({ ...WON, gameId: 'game-3' });
    finish();
    await settle();
    expect(r.state.analyses).toEqual({});
    expect(r.state.hints).toBe(false);
  });

  it('the AI is down -> a message; "Try again" and other moves ask again', async () => {
    await open(WON);
    onAnalysis = () => Promise.resolve([503, { message: 'The AI is unavailable right now.' }]);
    r.go(1);
    r.state.hints = true;
    await nextTick();
    await settle();
    expect(r.state.hintError).toBe('The AI is unavailable right now.');
    expect(r.analyzing.value).toBe(false);
    onAnalysis = (moveNo) => Promise.resolve([200, about(moveNo)]);
    r.retry();
    await settle();
    expect([r.state.hintError, r.analysis.value]).toEqual([null, about(1)]);
  });
});
