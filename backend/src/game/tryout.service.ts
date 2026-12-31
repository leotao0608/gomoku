import { BadRequestException, Injectable } from '@nestjs/common';
import type { Strength } from '../opponents/opponent';
import { AnalysisService, strengthOf, toRate } from './analysis.service';
import type { Hint } from './analysis.service';
import type { Replay } from './game.repository';
import { GameService } from './game.service';
import type { Status } from './game.service';
import { colorToMove, gridFromMoves, isOnBoard, statusAfter } from './rules';
import type { Color, Move } from './rules';

/** The same for every opponent, so that trying moves stays quick. */
export const TRY_SIMULATIONS = 400;

/** What happens after a move that you try out. */
export interface TryAnswer {
  status: Status; // after the AI's answer
  aiMove: Move | null; // null: your move ended the game
  winRate: number; // yours, 0..1
}

/**
 * The explore mode of a replay: "what if I had played there?". You try a move, the AI answers, and so on.
 *
 * Nothing is saved, and the server remembers nothing: every request says where the real game was left
 * (`step` = how many of its moves are on the board) and all moves tried since then, yours and the AI's.
 */
@Injectable()
export class TryoutService {
  constructor(
    private readonly games: GameService,
    private readonly analysis: AnalysisService,
  ) {}

  /** You have just tried the last one of these moves: the AI's answer. */
  async answer(
    gameId: string,
    step: number,
    tried: Move[],
  ): Promise<TryAnswer> {
    const game = await this.load(gameId, step);
    const moves = position(game, step, tried);
    const you = game.humanColor;
    if (colorToMove(moves.length) === you)
      throw new BadRequestException('The last move has to be yours.');

    const status = statusAfter(moves);
    if (status !== 'playing')
      return { status, aiMove: null, winRate: result(status, you) };
    return this.analysis.withAi(() => this.reply(moves, you, strength(game)));
  }

  /** The best moves for you in a position you tried out. */
  async hint(gameId: string, step: number, tried: Move[]): Promise<Hint> {
    const game = await this.load(gameId, step);
    const moves = position(game, step, tried);
    if (statusAfter(moves) !== 'playing')
      throw new BadRequestException('The game is over here.');
    if (colorToMove(moves.length) !== game.humanColor)
      throw new BadRequestException("It's not your turn.");
    return this.analysis.withAi(async () => ({
      moveNo: moves.length + 1,
      suggestions: await this.analysis.suggest(moves, strength(game)),
    }));
  }

  private async reply(
    moves: Move[],
    you: Color,
    strength: Strength,
  ): Promise<TryAnswer> {
    const { move, q } = await this.analysis.ask(moves, strength);
    const status = statusAfter([...moves, move]);
    const winRate = status === 'playing' ? toRate(-q) : result(status, you);
    return { status, aiMove: move, winRate };
  }

  private async load(gameId: string, step: number): Promise<Replay> {
    const game = await this.games.replay(gameId);
    if (game.status === 'playing')
      throw new BadRequestException(
        'You can try moves only when the game is over.',
      );
    if (step > game.stones.length)
      throw new BadRequestException(
        `The game has only ${game.stones.length} moves.`,
      );
    if (colorToMove(step) !== game.humanColor)
      throw new BadRequestException("It's not your turn.");
    return game;
  }
}

/** As your opponent, but always with the same number of simulations. */
const strength = (game: Replay): Strength => ({
  ...strengthOf(game.opponent),
  simulations: TRY_SIMULATIONS,
});

/** Your win rate when the game is over. */
const result = (status: Status, you: Color): number =>
  status === 'tie' ? 0.5 : status === `${you}_won` ? 1 : 0;

/** The real moves and then the tried ones. 400 if one of those is not possible. */
function position(game: Replay, step: number, tried: Move[]): Move[] {
  const moves = game.stones.slice(0, step).map((s) => s.move);
  for (const [row, col] of tried) {
    if (statusAfter(moves) !== 'playing')
      throw new BadRequestException(
        `The game is over after move ${moves.length}.`,
      );
    if (!isOnBoard(row, col) || gridFromMoves(moves)[row][col] !== 0)
      throw new BadRequestException(`[${row}, ${col}] is not an empty point.`);
    moves.push([row, col]);
  }
  return moves;
}
