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
import { STRENGTH } from '../opponents/opponent';
import type { AiMove, Opponent, OpponentKind } from '../opponents/opponent';
import { WeakOpponent } from '../opponents/weak.opponent';
import { reason } from '../reason';
import { GameRepository } from './game.repository';
import type {
  GameSummary,
  LevelRecord,
  NewMove,
  Owner,
  Replay,
} from './game.repository';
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

/**
 * One game that is being played. The moves are the truth; the board is rebuilt.
 *
 * It is kept in memory while someone plays, and every turn is also saved in the database
 * (game.repository.ts). A game that isn't in memory (after a restart, or 2 idle hours) is loaded from
 * there. Without a database, games live only in memory.
 */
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

export const GAME_TTL_MS = 2 * 60 * 60 * 1000; // games idle for 2 hours leave the memory
export const MAX_GAMES = 10_000; // memory guard for a public server
const LEVELS: OpponentKind[] = ['easy', 'medium', 'hard'];
export const GAMES_LISTED = 50; // "My games" shows only the newest ones

// what the player reads when something behind the backend doesn't work (503)
const AI_DOWN =
  'The AI is unavailable right now. Your move was taken back; please try again.';
const NOT_CREATED = 'The new game could not be saved. Please try again.';
const NOT_SAVED =
  'Your move could not be saved, so it was taken back. Please try again.';
const NOT_UNDONE = 'Your move could not be taken back. Please try again.';
const NOT_EXITED = 'The game could not be ended. Please try again.';
const NOT_LOADED =
  'Your game could not be loaded right now. Please try again in a moment.';
const NOT_LISTED =
  'Your games could not be loaded right now. Please try again in a moment.';

@Injectable()
export class GameService {
  private readonly games = new Map<string, Game>();
  private readonly logger = new Logger(GameService.name);

  // Dependency injection: NestJS creates the opponents and passes them in. Tests pass fakes instead.
  constructor(
    private readonly ai: AiClient, // medium and hard (the AI service)
    private readonly weak: WeakOpponent, // easy
    private readonly saved: GameRepository, // the database
  ) {}

  /**
   * A new game. If the human plays White, the AI (Black) makes its first move right away.
   * `owner`: whose "My games" it will be in.
   */
  async create(
    humanColor: Color,
    opponent: OpponentKind = 'medium',
    owner: Owner = {},
  ): Promise<GameView> {
    this.makeRoom();
    const game: Game = {
      id: randomUUID(), // hard to guess, so nobody can play in someone else's game
      humanColor,
      opponent,
      moves: [],
      status: 'playing',
      busy: true,
      lastActive: Date.now(),
    };
    this.games.set(game.id, game);
    try {
      const aiMove = humanColor === 'white' ? await this.aiTurn(game) : null;
      await this.saved
        .insertGame({ ...game, ...owner }, stonesFrom(game, 0, aiMove))
        .catch((e: unknown) => {
          throw this.unavailable('saving a new game failed', e, NOT_CREATED);
        });
      return this.view(game, null, aiMove);
    } catch (e) {
      this.games.delete(game.id); // no half-created game left behind
      throw e;
    } finally {
      game.busy = false;
    }
  }

  async get(gameId: string): Promise<GameView> {
    return this.view(await this.find(gameId), null, null);
  }

  /** The newest games of one account or browser, for the page "My games". */
  async list(owner: Owner): Promise<GameSummary[]> {
    return this.saved.findGames(owner, GAMES_LISTED).catch((e: unknown) => {
      throw this.unavailable('listing the games failed', e, NOT_LISTED);
    });
  }

  /** How often this user has won, lost and drawn: one line per level, also for levels never played. */
  async record(userId: string): Promise<LevelRecord[]> {
    const played = await this.saved.findRecord(userId).catch((e: unknown) => {
      throw this.unavailable('counting the games failed', e, NOT_LISTED);
    });
    return LEVELS.map(
      (opponent) =>
        played.find((line) => line.opponent === opponent) ?? {
          opponent,
          won: 0,
          lost: 0,
          drawn: 0,
        },
    );
  }

  /** The game move by move, always from the database: the memory doesn't keep what the AI thought. */
  async replay(anyId: string): Promise<Replay> {
    return this.fromDatabase(this.saved.findReplay(anyId.toLowerCase()));
  }

  /**
   * The human's move at (row, col), then the AI's answer (unless the game ended). Both are saved
   * together at the end, so the database never has to wait while the AI is thinking.
   */
  async play(gameId: string, row: number, col: number): Promise<GameView> {
    const game = await this.find(gameId);
    this.checkYourTurn(game);
    if (!isOnBoard(row, col))
      throw new BadRequestException(`[${row}, ${col}] is off the board.`);
    if (gridFromMoves(game.moves)[row][col] !== 0) {
      throw new BadRequestException(`[${row}, ${col}] is already taken.`);
    }

    game.lastActive = Date.now();
    const before = game.moves.length;
    game.busy = true;
    try {
      const status = this.place(game, [row, col]);
      const aiMove = status === 'playing' ? await this.aiTurn(game) : null; // null: you won, or a full board
      await this.saveTurn(game, before, aiMove);
      return this.view(game, [row, col], aiMove);
    } catch (e) {
      // take your move back too: the game is exactly as before, so the same request can simply be retried
      game.moves.length = before;
      game.status = 'playing';
      throw e;
    } finally {
      game.busy = false;
    }
  }

  /** Take back your last move and the AI's answer to it. Then it's your turn again. */
  async undo(gameId: string): Promise<GameView> {
    const game = await this.find(gameId);
    this.checkYourTurn(game);
    // it's your turn, so the last two stones are your move and the AI's answer
    const keep = game.moves.length - 2;
    if (keep < 0)
      throw new BadRequestException("You haven't played a move yet.");

    game.lastActive = Date.now();
    game.busy = true;
    try {
      await this.saved.undoMoves(game.id, keep);
      game.moves.length = keep;
      return this.view(game, null, null);
    } catch (e) {
      this.games.delete(game.id); // was it saved or not? load it again (see saveTurn)
      throw this.unavailable('taking a turn back failed', e, NOT_UNDONE);
    } finally {
      game.busy = false;
    }
  }

  /** Exit an unfinished game: it is deleted, also from "My games". */
  async exit(gameId: string): Promise<void> {
    const game = await this.find(gameId);
    this.checkYourTurn(game);
    game.busy = true; // no move can start while the game is being deleted
    try {
      await this.saved.deleteUnfinished(game.id);
    } catch (e) {
      throw this.unavailable('deleting a game failed', e, NOT_EXITED);
    } finally {
      this.games.delete(game.id); // if it failed: load it again, whatever the database has now
    }
  }

  // ---------- helpers ----------

  /**
   * May you change this game now? Otherwise 409 (the AI is still thinking) or 400.
   * Not async on purpose: with an `await` between this check and `game.busy = true`, two requests at the
   * same moment would both get through.
   */
  private checkYourTurn(game: Game): void {
    if (game.busy)
      throw new ConflictException(
        'A move is already being processed for this game.',
      );
    if (game.status !== 'playing')
      throw new BadRequestException(`The game is over (${game.status}).`);
    if (colorToMove(game.moves.length) !== game.humanColor)
      throw new BadRequestException("It's not your turn.");
  }

  /** The game from memory, or else from the database. */
  private async find(anyId: string): Promise<Game> {
    const gameId = anyId.toLowerCase(); // a UUID in capitals is the same game
    const inMemory = this.games.get(gameId);
    if (inMemory) return inMemory;

    const saved = await this.fromDatabase(this.saved.findGame(gameId));
    // two requests may have loaded it at the same time: both must use the SAME object, or `busy` is useless
    const loadedMeanwhile = this.games.get(gameId);
    if (loadedMeanwhile) return loadedMeanwhile;
    this.makeRoom();
    const game: Game = { ...saved, busy: false, lastActive: Date.now() };
    this.games.set(gameId, game);
    return game;
  }

  /** Wait for a game from the database. Database unavailable -> 503, no such game -> 404. */
  private async fromDatabase<T>(loading: Promise<T | null>): Promise<T> {
    const found = await loading.catch((e: unknown) => {
      throw this.unavailable('loading a game failed', e, NOT_LOADED);
    });
    if (!found)
      throw new NotFoundException(
        'No game with this id (it may have expired).',
      );
    return found;
  }

  /** Save the stones since move number `before`, and the result if the game is over. */
  private async saveTurn(
    game: Game,
    before: number,
    aiMove: AiMove | null,
  ): Promise<void> {
    try {
      const stones = stonesFrom(game, before, aiMove);
      await this.saved.saveTurn(game.id, stones, game.status);
    } catch (e) {
      // If the connection broke at the last moment, we can't know whether the turn was saved. So forget
      // the game here: the next request loads what the database really has.
      this.games.delete(game.id);
      throw this.unavailable('saving a turn failed', e, NOT_SAVED);
    }
  }

  private opponentOf(game: Game): Opponent {
    if (game.opponent === 'easy') return this.weak;
    // medium and hard: the same AI service with another network and number of simulations
    const strength = STRENGTH[game.opponent];
    return { chooseMove: (moves) => this.ai.chooseMove(moves, strength) };
  }

  /** Ask the AI for a move, check it (never trust another program blindly), play it. */
  private async aiTurn(game: Game): Promise<AiMove> {
    try {
      const aiMove = await this.opponentOf(game).chooseMove(
        game.moves.map((m) => [...m] as Move),
      );
      const [row, col] = aiMove.move;
      if (!isOnBoard(row, col) || gridFromMoves(game.moves)[row][col] !== 0) {
        throw new Error(`the AI chose an illegal move [${row}, ${col}]`);
      }
      this.place(game, [row, col]);
      return aiMove;
    } catch (e) {
      throw this.unavailable('AI failed', e, AI_DOWN);
    }
  }

  /** Add a move and update the status: five in a row wins, a full board is a tie. */
  private place(game: Game, move: Move): Status {
    const color = colorToMove(game.moves.length);
    game.moves.push(move);
    if (makesFive(gridFromMoves(game.moves), move[0], move[1]))
      game.status = `${color}_won`;
    else if (isFull(game.moves.length)) game.status = 'tie';
    return game.status;
  }

  /** The real reason goes to the server log; the player gets a short message without internals. */
  private unavailable(
    what: string,
    e: unknown,
    message: string,
  ): ServiceUnavailableException {
    this.logger.error(`${what}: ${reason(e)}`);
    return new ServiceUnavailableException(message);
  }

  /** Before a game comes into memory: drop the ones nobody plays any more, and refuse if it's still full. */
  private makeRoom(): void {
    const cutoff = Date.now() - GAME_TTL_MS;
    for (const [id, game] of this.games) {
      if (game.lastActive < cutoff && !game.busy) this.games.delete(id);
    }
    if (this.games.size >= MAX_GAMES) {
      throw new ServiceUnavailableException(
        'Too many games are running right now. Please try again later.',
      );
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

/** The stones after move number `before`, ready to save. If the AI moved, its stone is the last one. */
function stonesFrom(
  game: Game,
  before: number,
  aiMove: AiMove | null,
): NewMove[] {
  const stones = game.moves
    .slice(before)
    .map((move, i): NewMove => ({ moveNo: before + i + 1, move }));
  const last = stones.at(-1);
  if (aiMove && last) {
    last.q = aiMove.q;
    last.model = aiMove.model;
    if (aiMove.seconds !== undefined)
      last.thinkMs = Math.max(0, Math.round(aiMove.seconds * 1000));
  }
  return stones;
}
