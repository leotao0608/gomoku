import { IsInt, IsUUID, Max, Min } from 'class-validator';
import { SIZE } from '../rules';

/**
 * The body of POST /api/game/move. The decorators are checked by the ValidationPipe (src/setup.ts)
 * BEFORE the controller runs: anything else (a missing field, row 15, "7", an extra field) -> 400.
 */
export class MoveDto {
  @IsUUID()
  gameId!: string;

  @IsInt()
  @Min(0)
  @Max(SIZE - 1)
  row!: number;

  @IsInt()
  @Min(0)
  @Max(SIZE - 1)
  col!: number;
}
