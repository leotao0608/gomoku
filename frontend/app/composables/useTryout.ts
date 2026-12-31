/**
 * The explore mode of a replay, without any HTML: "what if I had played there?". You put a stone on an empty
 * point, the AI answers, and so on. The real game doesn't change, and nothing is saved.
 *
 * This file keeps the tried moves and asks the backend for the AI's answers. Which position is on the board,
 * and whose turn it is there, is decided in useReplay.ts, the only one that uses this.
 *
 *   POST /api/game/try        the AI's answer to your last move   {gameId, step, moves} -> TryAnswer
 *   POST /api/game/try/hint   its best moves for you there        the same              -> Hint
 */
import { reactive } from 'vue';
import { callApi, errorText } from './api';
import type { Hint, Move, Status } from './useGame';

/** What POST /api/game/try answers. */
export interface TryAnswer {
  status: Status;
  aiMove: Move | null; // null: your move ended the game
  winRate: number; // yours, 0..1
}

/** One tried stone, and what we know about the position after it. */
export interface TriedMove {
  move: Move;
  rate: number | null; // your win rate; null after your own move, until the AI has answered
  hint: Hint | null; // the AI's suggestions for your next move, if you asked for them
}

const tried = (move: Move, rate: number | null = null): TriedMove => ({ move, rate, hint: null });

export function useTryout(deps: { fetch: typeof fetch }) {
  const state = reactive({
    start: null as number | null, // how many moves of the real game are on the board; null: no explore mode
    moves: [] as TriedMove[], // the stones after them, yours and the AI's in turn
    thinking: false,
    error: null as string | null,
    placed: 0, // counts every new stone, so that the page can play its sound
  });
  let run = 0; // goes up when the moves change: the answer to an older question is thrown away

  function quit(): void {
    run++;
    state.start = null;
    state.moves = [];
    state.thinking = false;
    state.error = null;
  }

  /**
   * Your move after `step` moves of the real game and the first `keep` tried ones; the later ones are gone.
   * Your stone is there at once. `idle`: the server's AI does one thing at a time, so wait for this first.
   *   'answered'  the AI has replied, or your move ended the game
   *   'failed'    everything is as it was before your move, and state.error says why
   *   'replaced'  you have played another move or quit in the meantime
   */
  async function play(
    gameId: string,
    step: number,
    keep: number,
    move: Move,
    idle: Promise<unknown>,
  ): Promise<'answered' | 'failed' | 'replaced'> {
    const me = ++run;
    const before = { start: state.start, moves: state.moves };
    state.start = step;
    state.moves = [...state.moves.slice(0, keep), tried(move)];
    state.thinking = true;
    state.error = null;
    state.placed++;
    try {
      const request = body(gameId);
      await idle;
      if (me !== run) return 'replaced';
      const answer = await callApi<TryAnswer>(deps.fetch, 'POST', 'try', request);
      if (me !== run) return 'replaced';
      if (answer.aiMove) {
        state.moves.push(tried(answer.aiMove, answer.winRate));
        state.placed++;
      } else state.moves.at(-1)!.rate = answer.winRate;
      return 'answered';
    } catch (e) {
      if (me !== run) return 'replaced';
      Object.assign(state, before);
      state.error = errorText(e);
      return 'failed';
    } finally {
      if (me === run) state.thinking = false;
    }
  }

  /** The AI's best moves for you after this tried stone; they are kept with it. */
  async function askHint(gameId: string, after: TriedMove): Promise<void> {
    const request = body(gameId, state.moves.indexOf(after) + 1);
    after.hint = await callApi<Hint>(deps.fetch, 'POST', 'try/hint', request);
  }

  /** The question to the backend: the position after the first `count` tried stones. */
  const body = (gameId: string, count = state.moves.length) => ({
    gameId,
    step: state.start,
    moves: state.moves.slice(0, count).map((m) => m.move),
  });

  return { state, play, quit, askHint };
}
