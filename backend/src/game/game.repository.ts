import { Injectable } from '@nestjs/common';
import { DatabaseService } from '../database/database.service';
import type { OpponentKind } from '../opponents/opponent';
import type { Color } from './rules';

/** What we know about a game at the moment someone clicks Play. */
export interface NewGame {
  id: string;
  humanColor: Color;
  opponent: OpponentKind;
}

/**
 * Save a new game. The values: $1 = id, $2 = human color, $3 = opponent.
 * The other columns are left out: the database fills in their defaults (or NULL).
 */
const INSERT_GAME = `
  INSERT INTO games (id, human_color, opponent) VALUES ($1, $2, $3)
`;

/** All the SQL about games is in this file; the rest of the backend only calls these methods. */
@Injectable()
export class GameRepository {
  constructor(private readonly db: DatabaseService) {}

  async insertGame(game: NewGame): Promise<void> {
    await this.db.query(INSERT_GAME, [game.id, game.humanColor, game.opponent]);
  }
}
