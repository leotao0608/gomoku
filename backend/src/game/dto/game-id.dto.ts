import { IsUUID } from 'class-validator';

/** The body of POST /api/game/undo and /hint: which game? */
export class GameIdDto {
  @IsUUID()
  gameId!: string;
}
