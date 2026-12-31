/**
 * Tests for the explore mode of a replay (app/composables/useTryout.ts, through useReplay.ts), with a fake backend.
 * Run: npm test
 */
import { nextTick } from 'vue';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NOTICE_MS, SETTLE_MS, useReplay } from '../app/composables/useReplay';
import type { Replay } from '../app/composables/useReplay';
import type { Hint, Move } from '../app/composables/useGame';
import type { TryAnswer } from '../app/composables/useTryout';

const POINTS: Move[] = [[7, 3], [0, 0], [7, 4], [0, 2], [7, 5], [0, 4], [7, 6], [0, 6], [7, 7]];
/** You are Black and won with move 9: a row of five on row 7. */
const WON: Replay = {
  gameId: 'game-1',
  humanColor: 'black',
  opponent: 'medium',
  status: 'black_won',
  stones: POINTS.map((move, i) => ({ move, q: i % 2 ? 0 : null, thinkMs: null })),
};
const reply = (aiMove: Move | null, more: Partial<TryAnswer> = {}): TryAnswer => ({
  status: 'playing',
  aiMove,
  winRate: 0.4,
  ...more,
});
const HINT: Hint = { moveNo: 5, suggestions: [{ move: [5, 5], rate: 0.6 }] };

describe('explore mode', () => {
  let r: ReturnType<typeof useReplay>;
  let asked: [string, { gameId: string; step: number; moves: Move[] }][]; // the requests of the explore mode
  let onTry: () => Promise<[number, unknown]>;
  let onHint: () => Promise<[number, unknown]>;
  let onAnalysis: () => Promise<[number, unknown]>;

  beforeEach(async () => {
    vi.useFakeTimers();
    asked = [];
    const answers = [reply([10, 1]), reply([10, 3], { winRate: 0.3 }), reply([10, 5], { winRate: 0.2 })];
    onTry = () => Promise.resolve([200, answers.shift()]);
    onHint = () => Promise.resolve([200, HINT]);
    onAnalysis = () => Promise.resolve([200, { ...HINT, playedRate: 0.5, verdict: 'good' }]);
    r = useReplay({
      fetch: async (input, init) => {
        const path = String(input).replace('/api/game/', '');
        if (init?.body) asked.push([path, JSON.parse(init.body as string)]);
        const [status, body] = await (path.endsWith('/replay')
          ? Promise.resolve([200, WON] as const)
          : path === 'try' ? onTry() : path === 'try/hint' ? onHint() : onAnalysis());
        return new Response(JSON.stringify(body), { status });
      },
    });
    await r.open('game-1');
    r.go(2); // your turn
  });
  afterEach(() => vi.useRealTimers());

  /** A request that is answered when you call the returned function. */
  const later = (answer: unknown, status = 200) => {
    let finish!: () => void;
    const wait = new Promise<[number, unknown]>((resolve) => (finish = () => resolve([status, answer])));
    return { wait, finish };
  };
  const settle = () => vi.advanceTimersByTimeAsync(SETTLE_MS);

  // ---------- playing ----------

  it('your stone is there at once, then the AI answers; and so on', async () => {
    const { wait, finish } = later(reply([10, 1]));
    onTry = () => wait;
    const done = r.tryMove(8, 8);
    expect([r.state.step, r.total.value, r.tryout.start, r.tryout.thinking]).toEqual([3, 3, 2, true]);
    expect(r.moves.value).toEqual([...POINTS.slice(0, 2), [8, 8]]);
    expect(r.yourTurn.value).toBe(false);

    finish();
    await done;
    expect([r.state.step, r.total.value, r.tryout.thinking]).toEqual([4, 4, false]);
    expect(r.lastMove.value).toEqual([10, 1]);
    expect(r.yourTurn.value).toBe(true);

    onTry = () => Promise.resolve([200, reply([10, 3])]);
    await r.tryMove(8, 9);
    expect(asked).toEqual([
      ['try', { gameId: 'game-1', step: 2, moves: [[8, 8]] }],
      ['try', { gameId: 'game-1', step: 2, moves: [[8, 8], [10, 1], [8, 9]] }],
    ]);
    expect([r.state.step, r.tryout.placed]).toEqual([6, 4]); // four stones: four sounds
  });

  it('not your turn: a short message, and nothing is played', async () => {
    r.go(3); // after your own move
    await r.tryMove(8, 8);
    expect([r.state.notYourTurn, r.tryout.start]).toEqual([true, null]);
    await vi.advanceTimersByTimeAsync(NOTICE_MS - 1);
    await r.tryMove(8, 8); // clicked again: it stays longer
    await vi.advanceTimersByTimeAsync(NOTICE_MS - 1);
    expect(r.state.notYourTurn).toBe(true);
    await vi.advanceTimersByTimeAsync(1);
    expect(r.state.notYourTurn).toBe(false);

    r.go(2);
    onTry = () => later(null).wait;
    void r.tryMove(8, 8);
    await r.tryMove(8, 9); // while the AI is thinking
    expect(r.state.notYourTurn).toBe(true);
    r.go(2);
    await nextTick();
    expect(r.state.notYourTurn).toBe(false); // it was about another position
    expect(asked).toHaveLength(1);
  });

  it('nothing to try at the end of the game', async () => {
    r.go(9);
    expect([r.over.value, r.yourTurn.value]).toEqual([true, false]);
    await r.tryMove(8, 8);
    expect([r.state.notYourTurn, r.tryout.start, asked.length]).toEqual([false, null, 0]);
  });

  it('quitting: the real game again, where you left it', async () => {
    await r.tryMove(8, 8);
    await r.tryMove(8, 9);
    r.quitTry();
    expect([r.tryout.start, r.state.step, r.total.value]).toEqual([null, 2, 9]);
    r.go(9);
    expect(r.winningLine.value).toHaveLength(5);
  });

  // ---------- going back ----------

  it('another move after going back replaces the later ones', async () => {
    await r.tryMove(8, 8);
    await r.tryMove(8, 9);
    r.go(4);
    expect(r.moves.value).toEqual([...POINTS.slice(0, 2), [8, 8], [10, 1]]);
    await r.tryMove(5, 5);
    expect(asked.at(-1)![1].moves).toEqual([[8, 8], [10, 1], [5, 5]]);
    expect([r.state.step, r.total.value]).toEqual([6, 6]);
  });

  it('not before the position where it started, until you quit', async () => {
    r.go(4);
    await r.tryMove(8, 8);
    r.go(2);
    expect([r.state.step, r.moves.value]).toEqual([4, POINTS.slice(0, 4)]);
    await r.tryMove(5, 5); // another first move
    expect(asked.at(-1)![1]).toEqual({ gameId: 'game-1', step: 4, moves: [[5, 5]] });
    expect([r.tryout.start, r.total.value]).toEqual([4, 6]);
    r.quitTry();
    r.go(2);
    expect(r.state.step).toBe(2);
  });

  it('going back while the AI is thinking: its answer comes, but the shown position stays', async () => {
    const { wait, finish } = later(reply([10, 1]));
    onTry = () => wait;
    const done = r.tryMove(8, 8);
    r.go(2);
    finish();
    await done;
    expect([r.state.step, r.total.value]).toEqual([2, 4]);
  });

  it('an answer that is too late is thrown away', async () => {
    const first = later(reply([10, 1]));
    onTry = () => first.wait;
    const done = r.tryMove(8, 8);
    r.go(2);
    onTry = () => Promise.resolve([200, reply([11, 1])]);
    await r.tryMove(5, 5); // another move from the same position
    first.finish();
    await done;
    expect(r.moves.value.slice(2)).toEqual([[5, 5], [11, 1]]);
    expect(r.state.step).toBe(4);

    const second = later(reply([10, 1]));
    onTry = () => second.wait;
    const after = r.tryMove(8, 9);
    r.quitTry();
    second.finish();
    await after;
    expect([r.tryout.start, r.tryout.moves.length, r.state.step, r.total.value]).toEqual([null, 0, 2, 9]);
  });

  it('the AI is down: everything is as before, with a message', async () => {
    onTry = () => Promise.resolve([503, { message: 'The server is busy.' }]);
    await r.tryMove(8, 8);
    expect([r.tryout.start, r.state.step, r.total.value]).toEqual([null, 2, 9]);
    expect(r.tryout.error).toBe('The server is busy.');

    onTry = () => Promise.resolve([200, reply([10, 1])]);
    await r.tryMove(8, 8);
    expect(r.tryout.error).toBeNull();
    await r.tryMove(8, 9);
    r.go(4);
    onTry = () => Promise.resolve([503, { message: 'The server is busy.' }]);
    await r.tryMove(5, 5);
    expect([r.state.step, r.total.value]).toEqual([4, 6]); // the replaced moves are back too
  });

  // ---------- the end ----------

  it('your move makes five: the AI has nothing to answer', async () => {
    r.go(8);
    onTry = () => Promise.resolve([200, reply(null, { status: 'black_won', winRate: 1 })]);
    await r.tryMove(7, 2);
    expect([r.state.step, r.over.value, r.winningLine.value.length]).toEqual([9, true, 5]);
    expect(r.currentPoint.value).toEqual({ moveNo: 9, rate: 1 });
  });

  // ---------- the curve ----------

  it('a second curve for the tried moves; the real one stays', async () => {
    const real = r.curve.value;
    expect(r.triedCurve.value).toEqual([]);
    await r.tryMove(8, 8);
    await r.tryMove(8, 9);
    expect(r.triedCurve.value).toEqual([{ moveNo: 4, rate: 0.4 }, { moveNo: 6, rate: 0.3 }]);
    expect(r.curve.value).toEqual(real);
    expect(r.currentPoint.value).toEqual({ moveNo: 6, rate: 0.3 });
    r.go(3); // your tried stone: the newest point is a real one, from before
    expect(r.currentPoint.value).toEqual({ moveNo: 2, rate: 0.5 });
  });

  // ---------- suggestions ----------

  it('suggests your next move there, once per position', async () => {
    await r.tryMove(8, 8);
    r.state.hints = true;
    await nextTick();
    expect([r.analyzing.value, r.subject.value]).toEqual([true, null]);
    await settle();
    expect(asked.at(-1)).toEqual(['try/hint', { gameId: 'game-1', step: 2, moves: [[8, 8], [10, 1]] }]);
    expect([r.tryHint.value, r.suggestedMoves.value]).toEqual([HINT, [[5, 5]]]);
    r.go(3); // the AI's turn: nothing to suggest
    await settle();
    expect([r.tryHint.value, r.suggestedMoves.value, r.analyzing.value]).toEqual([null, [], false]);
    r.go(4);
    await settle();
    expect(asked.filter(([path]) => path === 'try/hint')).toHaveLength(1);
  });

  it('waits for a running search before it asks for the answer: the AI does one thing at a time', async () => {
    const { wait, finish } = later({ ...HINT, playedRate: 0.5, verdict: 'good' });
    onAnalysis = () => wait;
    r.state.hints = true;
    await nextTick();
    await settle();
    const done = r.tryMove(8, 8);
    await settle();
    expect([r.state.step, asked.length]).toEqual([3, 0]);
    finish();
    await done;
    expect([r.state.step, asked.length]).toEqual([4, 1]);
  });

  it('another replay starts without the tried moves', async () => {
    await r.tryMove(8, 8);
    r.close();
    await r.open('game-1');
    expect([r.tryout.start, r.state.step, r.total.value]).toEqual([null, 9, 9]);
  });
});
