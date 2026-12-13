import { IsIn, IsOptional } from 'class-validator';
import type { Color } from '../rules';
import type { OpponentKind } from '../../opponents/opponent';

/** The body of POST /api/game/create. Checked by the ValidationPipe (src/setup.ts): otherwise 400. */
export class CreateGameDto {
  @IsIn(['black', 'white'])
  humanColor!: Color;

  @IsOptional()
  @IsIn(['strong', 'weak'])
  opponent?: OpponentKind; // default: strong (the network + MCTS)
}
