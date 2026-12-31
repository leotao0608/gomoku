import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsInt,
  IsUUID,
  Max,
  Min,
  ValidateBy,
} from 'class-validator';
import { isOnBoard, SIZE } from '../rules';
import type { Move } from '../rules';

/** Every item is a point on the board: [row, col]. */
const AreMoves = (): PropertyDecorator =>
  ValidateBy(
    {
      name: 'areMoves',
      validator: {
        validate: (x: unknown) =>
          Array.isArray(x) &&
          x.length === 2 &&
          isOnBoard(x[0] as number, x[1] as number),
        defaultMessage: () => 'every move must be [row, col] on the board',
      },
    },
    { each: true },
  );

/** The body of POST /api/game/try and /try/hint: a position of the explore mode (tryout.service.ts). */
export class TryDto {
  @IsUUID()
  gameId!: string;

  @IsInt()
  @Min(0)
  @Max(SIZE * SIZE)
  step!: number; // how many moves of the real game are on the board

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(SIZE * SIZE)
  @AreMoves()
  moves!: Move[]; // the moves tried after them, yours and the AI's in turn
}
