import {
  BadRequestException,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { AiClient } from '../ai/ai.client';
import { STRENGTH } from '../opponents/opponent';
import type { AiMove, OpponentKind, Strength } from '../opponents/opponent';
import type { Replay } from './game.repository';
import { reason } from '../reason';
import { GameService } from './game.service';
import {
  colorToMove,
  fivePoints,
  gridFromMoves,
  isFull,
  isOnBoard,
  makesFive,
  stoneOf,
} from './rules';
import type { Move } from './rules';

/** How good a move was, compared with the one the AI suggests. */
export type Verdict =
  | 'win' // it made five
  | 'best' // the AI's first choice
  | 'good' // about as good as the AI's first choice
  | 'inaccurate' // a bit worse
  | 'mistake' // much worse
  | 'missed_win' // the suggested move would have made five
  | 'lost'; // the game was already lost: no move could have helped

/** One move the AI suggests to you. */
export interface Suggestion {
  move: Move;
  rate: number; // your win rate, 0..1, if you play it
}

/** The AI's suggestions for one move of yours. */
export interface Hint {
  moveNo: number; // which move of the game this is about, 1 = the first stone
  suggestions: Suggestion[]; // best first; only one if there is no real choice (e.g. a forced block)
}

/** In a replay: also what the AI thinks about the move you really played. */
export interface Analysis extends Hint {
  playedRate: number; // your win rate after it
  verdict: Verdict;
}

export const MAX_SUGGESTIONS = 3;

// How much win rate (0..1) a move may lose, compared with the AI's first choice
export const GOOD_LOSS = 0.05;
export const INACCURATE_LOSS = 0.15;
export const LOST_BELOW = 0.05; // under 5% even with the best move: the game was already lost

const MAX_FORCED = 8; // see valueAfter()

/**
 * The AI as your coach: which moves would it play for you, and (in a replay) how good was yours? It asks
 * the same AI service as the game, with the network and simulations of your opponent (easy has no network:
 * as medium).
 *   1. the position BEFORE your move  -> the AI's best three moves, and your win rate with each of them
 *   2. the position AFTER your move   -> your win rate with your own move (replay only)
 * The difference decides the verdict. The AI isn't perfect, so neither are its comments.
 *
 * The explore mode of a replay (tryout.service.ts) asks the AI with the same functions.
 */
@Injectable()
export class AnalysisService {
  private readonly logger = new Logger(AnalysisService.name);

  constructor(
    private readonly games: GameService,
    private readonly ai: AiClient,
  ) {}

  /** While you play: the best moves for you now. */
  async hint(gameId: string): Promise<Hint> {
    const game = await this.games.get(gameId);
    if (game.status !== 'playing')
      throw new BadRequestException(`The game is over (${game.status}).`);
    if (game.toMove !== game.humanColor)
      throw new BadRequestException("It's not your turn.");
    return this.withAi(async () => ({
      moveNo: game.moves.length + 1,
      suggestions: await this.suggest(game.moves, strengthOf(game.opponent)),
    }));
  }

  /** In the replay of a finished game: how good was your move number `moveNo`? */
  async analyze(gameId: string, moveNo: number): Promise<Analysis> {
    const game = await this.games.replay(gameId);
    if (game.status === 'playing')
      throw new BadRequestException(
        'The AI comments on your moves only when the game is over.',
      );
    if (!game.stones[moveNo - 1] || colorToMove(moveNo - 1) !== game.humanColor)
      throw new BadRequestException(`Move ${moveNo} is not one of your moves.`);

    return this.withAi(() => this.compare(game, moveNo));
  }

  /** Do something that needs the AI service. If that fails: 503, and the reason goes to the log. */
  async withAi<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (e) {
      this.logger.error(`analysis failed: ${reason(e)}`);
      throw new ServiceUnavailableException('The server is busy.');
    }
  }

  private async compare(game: Replay, moveNo: number): Promise<Analysis> {
    const moves = game.stones.map((s) => s.move);
    const before = moves.slice(0, moveNo - 1);
    const played = moves[moveNo - 1];
    const strength = strengthOf(game.opponent);
    const suggestions = await this.suggest(before, strength);
    const best = suggestions[0];
    const answer = (playedRate: number, verdict: Verdict): Analysis => ({
      moveNo,
      suggestions: withPlayed(suggestions, played, playedRate),
      playedRate,
      verdict,
    });

    if (endsGame(before, played)) return answer(1, 'win');
    if (samePoint(played, best.move)) return answer(best.rate, 'best');

    const playedRate = toRate(
      savedValue(game, moveNo) ??
        (await this.valueAfter([...before, played], strength)),
    );
    if (endsGame(before, best.move)) return answer(playedRate, 'missed_win');
    if (best.rate < LOST_BELOW) return answer(playedRate, 'lost');
    const loss = best.rate - playedRate;
    if (loss < GOOD_LOSS) return answer(playedRate, 'good');
    if (loss < INACCURATE_LOSS) return answer(playedRate, 'inaccurate');
    return answer(playedRate, 'mistake');
  }

  /**
   * How good these moves are for the player who made the last one: -1 (lost) .. +1 (won). That is the
   * opposite of what the AI expects for the other side.
   *
   * When the other side must block a four, the AI answers without a search, and its estimate is only a
   * quick guess. So play the block and ask again, until there is a real search (or a five).
   */
  private async valueAfter(moves: Move[], strength: Strength): Promise<number> {
    let sign = -1;
    for (let i = 0; ; i++) {
      if (isFull(moves.length)) return 0;
      const ai = await this.ask(moves, strength);
      const certain = !ai.forced || Math.abs(ai.q) === 1;
      if (certain || i === MAX_FORCED) return sign * ai.q;
      moves = [...moves, ai.move];
      sign = -sign;
    }
  }

  /** The best moves for the side to move, best first. */
  async suggest(moves: Move[], strength: Strength): Promise<Suggestion[]> {
    const found = await this.ai.suggest(moves, MAX_SUGGESTIONS, strength);
    found.forEach(({ move }) => checkMove(moves, move));
    return found.map(({ move, q }) => ({ move, rate: toRate(q) }));
  }

  /** The AI's move for the side to move, with its estimate. */
  async ask(
    moves: Move[],
    strength: Strength,
  ): Promise<AiMove & { q: number }> {
    const ai = await this.ai.chooseMove(moves, strength);
    checkMove(moves, ai.move);
    if (typeof ai.q !== 'number') throw new Error('the AI gave no estimate');
    return { ...ai, q: ai.q };
  }
}

/** As strong as your opponent. */
export const strengthOf = (opponent: OpponentKind): Strength =>
  STRENGTH[opponent === 'easy' ? 'medium' : opponent];

/** Never trust another program blindly: is this an empty point? */
function checkMove(moves: Move[], [row, col]: Move): void {
  if (!isOnBoard(row, col) || gridFromMoves(moves)[row][col] !== 0)
    throw new Error(`the AI suggested an illegal move [${row}, ${col}]`);
}

const samePoint = (a: Move, b: Move): boolean => a[0] === b[0] && a[1] === b[1];

/**
 * If your move is the AI's second or third choice, we now know its win rate from a full search. Use it in
 * the list too, so the page doesn't show two different numbers for the same move.
 */
function withPlayed(
  suggestions: Suggestion[],
  played: Move,
  playedRate: number,
): Suggestion[] {
  const [best, ...others] = suggestions;
  const rates = others.map(({ move, rate }) => ({
    move,
    rate: samePoint(move, played) ? Math.min(playedRate, best.rate) : rate,
  }));
  return [best, ...rates.sort((a, b) => b.rate - a.rate)];
}

/**
 * The value of the human's move `moveNo` if the game already knows it: the AI's estimate after its
 * answer, turned around. That saves a search. null if there is no estimate (easy), or if the answer
 * was a forced block (only a quick guess, see valueAfter).
 */
function savedValue(game: Replay, moveNo: number): number | null {
  const q = game.stones[moveNo]?.q; // the stone after move number moveNo
  if (typeof q !== 'number') return null;
  const grid = gridFromMoves(game.stones.slice(0, moveNo).map((s) => s.move));
  const wasForced = fivePoints(grid, stoneOf(game.humanColor)).length > 0;
  return wasForced && Math.abs(q) !== 1 ? null : -q;
}

/** Does this move make five in a row? */
function endsGame(before: Move[], move: Move): boolean {
  return makesFive(gridFromMoves([...before, move]), move[0], move[1]);
}

/** An expected result from -1 (lost) to +1 (won) as a win rate from 0 to 1. */
export const toRate = (value: number): number => (value + 1) / 2;
