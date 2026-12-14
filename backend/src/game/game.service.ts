import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { AiClient } from '../ai/ai.client';
import { SIMULATIONS } from '../opponents/opponent';
import type { AiMove, Opponent, OpponentKind } from '../opponents/opponent';
import { WeakOpponent } from '../opponents/weak.opponent';
import {
  colorToMove,
  gridFromMoves,
  isFull,
  isOnBoard,
  makesFive,
  other,
} from './rules';
import type { Color, Grid, Move } from './rules';

export type Status = 'playing' | 'black_won' | 'white_won' | 'tie';

/** One game, kept in memory (PostgreSQL comes later). The moves are the truth; the board is rebuilt. */
interface Game {
  id: string;
  humanColor: Color;
  opponent: OpponentKind;
  moves: Move[];
  status: Status;
  busy: boolean; // a move is being processed: a second request for this game must wait
  lastActive: number; // Date.now() of the last request, to forget abandoned games
}

/** What the frontend gets back after every request. */
export interface GameView {
  gameId: string;
  humanColor: Color;
  aiColor: Color;
  opponent: OpponentKind;
  moves: Move[];
  board: Grid; // 0 empty, 1 Black, 2 White; board[row][col]
  status: Status;
  toMove: Color | null; // null when the game is over
  yourMove: Move | null; // the move this request played for you
  aiMove: AiMove | null; // the AI's answer in this request (null if it didn't move)
}

export const GAME_TTL_MS = 2 * 60 * 60 * 1000; // games idle for 2 hours are forgotten
export const MAX_GAMES = 10_000; // memory guard for a public server

@Injectable()
export class GameService {
  private readonly games = new Map<string, Game>();
  private readonly logger = new Logger(GameService.name);

  // Dependency injection: NestJS creates the opponents and passes them in. Tests pass fakes instead.
  constructor(
    private readonly ai: AiClient, // medium and hard (the AI service)
    private readonly weak: WeakOpponent, // easy
  ) {}

  /** A new game. If the human plays White, the AI (Black) makes its first move right away. */
  async create(
    humanColor: Color,
    opponent: OpponentKind = 'medium',
  ): Promise<GameView> {
    this.forgetOldGames();
    if (this.games.size >= MAX_GAMES) {
      throw new ServiceUnavailableException(
        'Too many games are running right now. Please try again later.',
      );
    }
    const game: Game = {
      id: randomUUID(), // hard to guess, so nobody can play in someone else's game
      humanColor,
      opponent,
      moves: [],
      status: 'playing',
      busy: false,
      lastActive: Date.now(),
    };
    this.games.set(game.id, game);
    if (humanColor === 'black') return this.view(game, null, null);

    game.busy = true;
    try {
      const aiMove = await this.aiTurn(game);
      return this.view(game, null, aiMove);
    } catch (e) {
      this.games.delete(game.id); // no half-created game left behind
      throw this.aiUnavailable(e);
    } finally {
      game.busy = false;
    }
  }

  get(gameId: string): GameView {
    return this.view(this.find(gameId), null, null);
  }

  /** The human's move at (row, col), then the AI's answer (unless the game ended). */
  async play(gameId: string, row: number, col: number): Promise<GameView> {
    const game = this.find(gameId);
    if (game.busy)
      throw new ConflictException(
        'A move is already being processed for this game.',
      );
    if (game.status !== 'playing')
      throw new BadRequestException(`The game is over (${game.status}).`);
    if (colorToMove(game.moves.length) !== game.humanColor)
      throw new BadRequestException("It's not your turn.");
    if (!isOnBoard(row, col))
      throw new BadRequestException(`[${row}, ${col}] is off the board.`);
    if (gridFromMoves(game.moves)[row][col] !== 0) {
      throw new BadRequestException(`[${row}, ${col}] is already taken.`);
    }

    game.lastActive = Date.now();
    const before = game.moves.length;
    this.place(game, [row, col]);
    if (game.status !== 'playing') return this.view(game, [row, col], null); // you won, or a full board

    game.busy = true;
    try {
      const aiMove = await this.aiTurn(game);
      return this.view(game, [row, col], aiMove);
    } catch (e) {
      // take your move back too: the game is exactly as before, so the same request can simply be retried
      game.moves.length = before;
      game.status = 'playing';
      throw this.aiUnavailable(e);
    } finally {
      game.busy = false;
    }
  }

  // ---------- helpers ----------

  private find(gameId: string): Game {
    const game = this.games.get(gameId);
    if (!game)
      throw new NotFoundException(
        'No game with this id (it may have expired).',
      );
    return game;
  }

  private opponentOf(game: Game): Opponent {
    if (game.opponent === 'easy') return this.weak;
    // medium and hard: the same AI service, only the number of simulations differs
    const simulations = SIMULATIONS[game.opponent];
    return { chooseMove: (moves) => this.ai.chooseMove(moves, simulations) };
  }

  /** Ask the AI for a move, check it (never trust another program blindly), play it. */
  private async aiTurn(game: Game): Promise<AiMove> {
    const aiMove = await this.opponentOf(game).chooseMove(
      game.moves.map((m) => [...m] as Move),
    );
    const [row, col] = aiMove.move;
    if (!isOnBoard(row, col) || gridFromMoves(game.moves)[row][col] !== 0) {
      throw new Error(`the AI chose an illegal move [${row}, ${col}]`);
    }
    this.place(game, [row, col]);
    return aiMove;
  }

  /** Add a move and update the status: five in a row wins, a full board is a tie. */
  private place(game: Game, move: Move): void {
    const color = colorToMove(game.moves.length);
    game.moves.push(move);
    if (makesFive(gridFromMoves(game.moves), move[0], move[1]))
      game.status = `${color}_won`;
    else if (isFull(game.moves.length)) game.status = 'tie';
  }

  /** The real reason goes to the server log; the player gets a short message without internals. */
  private aiUnavailable(e: unknown): ServiceUnavailableException {
    this.logger.error(
      `AI failed: ${e instanceof Error ? e.message : String(e)}`,
    );
    return new ServiceUnavailableException(
      'The AI is unavailable right now. Your move was taken back; please try again.',
    );
  }

  private forgetOldGames(): void {
    const cutoff = Date.now() - GAME_TTL_MS;
    for (const [id, game] of this.games) {
      if (game.lastActive < cutoff && !game.busy) this.games.delete(id);
    }
  }

  private view(
    game: Game,
    yourMove: Move | null,
    aiMove: AiMove | null,
  ): GameView {
    return {
      gameId: game.id,
      humanColor: game.humanColor,
      aiColor: other(game.humanColor),
      opponent: game.opponent,
      moves: game.moves.map((m) => [...m] as Move),
      board: gridFromMoves(game.moves),
      status: game.status,
      toMove: game.status === 'playing' ? colorToMove(game.moves.length) : null,
      yourMove,
      aiMove,
    };
  }
}
