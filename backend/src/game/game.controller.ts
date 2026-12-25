import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { CreateGameDto } from './dto/create-game.dto';
import { MoveDto } from './dto/move.dto';
import { GameService } from './game.service';
import { CREATE_PER_MINUTE, MINUTE_MS, MOVE_PER_MINUTE } from '../rate-limit';
import type { GameView } from './game.service';

/**
 * The game API (all under /api, see src/setup.ts):
 *   POST /api/game/create  {humanColor: "black" | "white", opponent?: "easy" | "medium" | "hard"}  -> 201 GameView
 *   POST /api/game/move    {gameId, row, col}                                            -> 200 GameView
 *   GET  /api/game/:id                                                                   -> 200 GameView
 * Errors are normal HTTP errors {statusCode, message, error}, never stack traces:
 *   400 bad request body / illegal move / game over, 404 unknown game, 409 a move is already running,
 *   429 too many requests from your IP (src/rate-limit.ts), 503 the AI or the database is unavailable
 *   (your move is taken back)
 */
@Controller('game')
export class GameController {
  constructor(private readonly games: GameService) {}

  @Post('create')
  @Throttle({ default: { limit: CREATE_PER_MINUTE, ttl: MINUTE_MS } })
  create(@Body() dto: CreateGameDto): Promise<GameView> {
    return this.games.create(dto.humanColor, dto.opponent ?? 'medium');
  }

  @Post('move')
  @Throttle({ default: { limit: MOVE_PER_MINUTE, ttl: MINUTE_MS } })
  @HttpCode(200) // a move changes an existing game, it doesn't create anything: 200, not 201
  move(@Body() dto: MoveDto): Promise<GameView> {
    return this.games.play(dto.gameId, dto.row, dto.col);
  }

  @Get(':id')
  get(@Param('id', new ParseUUIDPipe()) id: string): Promise<GameView> {
    return this.games.get(id);
  }
}
