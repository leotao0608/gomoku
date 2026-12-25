import { Injectable } from '@nestjs/common';
import type { PoolClient } from 'pg';
import { DatabaseService } from '../database/database.service';
import type { OpponentKind } from '../opponents/opponent';
import type { Status } from './game.service';
import type { Color, Move } from './rules';

/** What we know about a game at the moment someone clicks Play. */
export interface NewGame {
  id: string;
  humanColor: Color;
  opponent: OpponentKind;
}

/** One stone to save. */
export interface NewMove {
  moveNo: number; // 1 = the first stone of the game
  move: Move; // [row, col]
  q?: number | null; // only the AI's moves: its expected result, -1 .. +1
  thinkMs?: number | null; // only the AI's moves: thinking time in milliseconds
  model?: string; // only medium and hard: the network that chose this move
}

/** A game read back from the database, with everything needed to go on playing. */
export interface SavedGame {
  id: string;
  humanColor: Color;
  opponent: OpponentKind;
  status: Status;
  moves: Move[]; // in the order they were played
}

/** What FIND_GAME gives back. */
interface GameRow {
  human_color: Color;
  opponent: OpponentKind;
  status: Status;
}

/** One stone of a replay. `q` and `thinkMs` are null for the human's stones; the easy AI has no `q`. */
export interface ReplayStone {
  move: Move;
  q: number | null;
  thinkMs: number | null;
}

/** A game to look at again, move by move. */
export interface Replay {
  gameId: string;
  humanColor: Color;
  opponent: OpponentKind;
  status: Status;
  stones: ReplayStone[]; // in the order they were played
}

/**
 * Save a new game. The values: $1 = id, $2 = human color, $3 = opponent.
 * The other columns are left out: the database fills in their defaults (or NULL).
 */
const INSERT_GAME = `
  INSERT INTO games (id, human_color, opponent) VALUES ($1, $2, $3)
`;

/**
 * Save one stone. The values: $1 = game id, $2 = move number, $3 = row, $4 = column,
 * $5 = q, $6 = thinking time in ms (the last two are NULL for the human's stones).
 */
const INSERT_MOVE = `
  INSERT INTO moves (game_id, move_no, row_no, col_no, q, think_ms) VALUES ($1, $2, $3, $4, $5, $6)
`;

/**
 * Remember which network plays this game, but only if none is stored yet: if the server gets a new
 * network in the middle of a game, the first one stays.
 * The values: $1 = game id, $2 = the name of the network.
 */
const SET_MODEL = `UPDATE games SET ai_model = $2 WHERE id = $1 AND ai_model IS NULL
`;

/**
 * The game is over: store the result and the time it ended (the database's clock: now()).
 * The values: $1 = game id, $2 = the new status.
 */
const FINISH_GAME = `
  UPDATE games SET status = $2, finished_at = now() WHERE id = $1 
`;

/**
 * Read one game: its human_color, opponent and status.
 * The value: $1 = game id.
 */
const FIND_GAME = `
  SELECT human_color, opponent, status FROM games WHERE id = $1 
`;

/**
 * Read the stones of one game: row_no and col_no, in the order they were played.
 * The value: $1 = game id.
 */
const FIND_MOVES = `
  SELECT row_no, col_no FROM moves WHERE game_id = $1 ORDER BY move_no
`;

/**
 * Read the stones of one game for the replay: row_no, col_no, q and think_ms, in the order they
 * were played.
 * The value: $1 = game id.
 */
const FIND_REPLAY = `SELECT row_no, col_no, q, think_ms FROM moves WHERE game_id = $1 ORDER BY move_no
`;

/**
 * Undo: delete the last stones of one game, so that only the first $2 stones stay.
 * The values: $1 = game id, $2 = how many stones stay.
 */
const UNDO_MOVES = `
  DELETE FROM moves WHERE game_id = $1 AND move_no > $2
`;

/**
 * All the SQL about games is in this file; the rest of the backend only calls these methods.
 * Without a database (DATABASE_URL not set) nothing is saved, and no saved game is ever found.
 */
@Injectable()
export class GameRepository {
  constructor(private readonly db: DatabaseService) {}

  /**
   * Save a new game, together with the stones already on the board (the AI's first move, if you play
   * White). In one TRANSACTION: a saved game never waits for a first move that was lost.
   */
  async insertGame(game: NewGame, stones: NewMove[] = []): Promise<void> {
    if (!this.db.enabled) return;
    await this.db.transaction(async (client) => {
      await client.query(INSERT_GAME, [
        game.id,
        game.humanColor,
        game.opponent,
      ]);
      await this.insertStones(client, game.id, stones);
    });
  }

  /**
   * Save the stones of one turn (yours and the AI's answer) and, if the game is over, its result.
   * All in one TRANSACTION: if anything fails, nothing of this turn is saved.
   */
  async saveTurn(
    gameId: string,
    stones: NewMove[],
    status: Status,
  ): Promise<void> {
    if (!this.db.enabled) return;
    await this.db.transaction(async (client) => {
      await this.insertStones(client, gameId, stones);
      if (status !== 'playing') {
        await client.query(FINISH_GAME, [gameId, status]);
      }
    });
  }

  /**
   * Take back the last turn (your stone and the AI's answer): only the first `keep` stones stay.
   * It must delete exactly two stones. If not, something is wrong with the SQL or the game, and the
   * TRANSACTION brings every stone back.
   */
  async undoMoves(gameId: string, keep: number): Promise<void> {
    if (!this.db.enabled) return;
    await this.db.transaction(async (client) => {
      const { rowCount } = await client.query(UNDO_MOVES, [gameId, keep]);
      if (rowCount !== 2)
        throw new Error(`undo deleted ${rowCount ?? 'no'} stones, not 2`);
    });
  }

  /** The saved game with this id, or null if there is none. */
  async findGame(id: string): Promise<SavedGame | null> {
    const game = await this.findRow(id);
    if (!game) return null;
    const moves = await this.db.query<{ row_no: number; col_no: number }>(
      FIND_MOVES,
      [id],
    );
    return {
      id,
      humanColor: game.human_color,
      opponent: game.opponent,
      status: game.status,
      moves: moves.map((m): Move => [m.row_no, m.col_no]),
    };
  }

  /** The same game for the replay: with what the AI thought about each of its moves. */
  async findReplay(id: string): Promise<Replay | null> {
    const game = await this.findRow(id);
    if (!game) return null;
    const stones = await this.db.query<{
      row_no: number;
      col_no: number;
      q: number | null;
      think_ms: number | null;
    }>(FIND_REPLAY, [id]);
    return {
      gameId: id,
      humanColor: game.human_color,
      opponent: game.opponent,
      status: game.status,
      stones: stones.map((s) => ({
        move: [s.row_no, s.col_no],
        q: s.q,
        thinkMs: s.think_ms,
      })),
    };
  }

  /** The row of this game in the table `games`, or null. */
  private async findRow(id: string): Promise<GameRow | null> {
    if (!this.db.enabled) return null;
    const [game] = await this.db.query<GameRow>(FIND_GAME, [id]);
    return game ?? null;
  }

  /** `client`: the connection of the transaction these stones belong to */
  private async insertStones(
    client: PoolClient,
    gameId: string,
    stones: NewMove[],
  ): Promise<void> {
    for (const { moveNo, move, q, thinkMs, model } of stones) {
      const [row, col] = move;
      await client.query(INSERT_MOVE, [
        gameId,
        moveNo,
        row,
        col,
        q ?? null,
        thinkMs ?? null,
      ]);
      if (model) await client.query(SET_MODEL, [gameId, model]);
    }
  }
}
