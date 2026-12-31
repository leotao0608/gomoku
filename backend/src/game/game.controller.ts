import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseIntPipe,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { AuthService } from '../auth/auth.service';
import { SessionToken } from '../auth/session';
import { AnalysisService } from './analysis.service';
import type { Analysis, Hint } from './analysis.service';
import { CreateGameDto } from './dto/create-game.dto';
import { GameIdDto } from './dto/game-id.dto';
import { MoveDto } from './dto/move.dto';
import { TryDto } from './dto/try.dto';
import { GameService } from './game.service';
import {
  ANALYSIS_PER_MINUTE,
  CREATE_PER_MINUTE,
  MINUTE_MS,
  MOVE_PER_MINUTE,
} from '../rate-limit';
import type { GameSummary, LevelRecord, Replay } from './game.repository';
import { PlayerId } from './player-id';
import type { GameView } from './game.service';
import { TryoutService } from './tryout.service';
import type { TryAnswer } from './tryout.service';

/**
 * The game API (all under /api, see src/setup.ts):
 *   POST /api/game/create  {humanColor: "black" | "white", opponent?: "easy" | "medium" | "hard"}  -> 201 GameView
 *   POST /api/game/move    {gameId, row, col}                                            -> 200 GameView
 *   POST /api/game/undo    {gameId}   take back your last move and the AI's answer           -> 200 GameView
 *   POST /api/game/exit    {gameId}   leave an unfinished game: it is deleted            -> 204
 *   POST /api/game/hint    {gameId}   the AI's best three moves for you now              -> 200 Hint
 *   POST /api/game/try     {gameId, step, moves}   replay, explore mode: the AI's answer to a move you try -> 200 TryAnswer
 *   POST /api/game/try/hint   the same body   the AI's best three moves for you there     -> 200 Hint
 *   GET  /api/game/mine    your newest games                                             -> 200 GameSummary[]
 *   GET  /api/game/record  how often you won, lost and drew on each level (accounts only) -> 200 LevelRecord[]
 *   GET  /api/game/:id                                                                   -> 200 GameView
 *   GET  /api/game/:id/replay   every stone, with the AI's estimate and thinking time    -> 200 Replay
 *   GET  /api/game/:id/analysis/:moveNo   the AI's comment on one of your moves           -> 200 Analysis
 * create and mine: who is playing? If you are logged in, your account (auth/session.ts), otherwise your
 *   browser (player-id.ts). A game belongs to one of them, and stays there when you log in or out.
 * Errors are normal HTTP errors {statusCode, message, error}, never stack traces:
 *   400 bad request body / illegal move / game over, 404 unknown game, 409 a move is already running,
 *   429 too many requests from your IP (src/rate-limit.ts), 503 the AI or the database is unavailable
 *   (your move is taken back)
 */
@Controller('game')
export class GameController {
  constructor(
    private readonly games: GameService,
    private readonly analysis: AnalysisService,
    private readonly tryout: TryoutService,
    private readonly auth: AuthService,
  ) {}

  @Post('create')
  @Throttle({ default: { limit: CREATE_PER_MINUTE, ttl: MINUTE_MS } })
  async create(
    @Body() dto: CreateGameDto,
    @SessionToken() token?: string,
    @PlayerId(new ParseUUIDPipe({ optional: true })) playerId?: string,
  ): Promise<GameView> {
    const { humanColor, opponent = 'medium' } = dto;
    const user = await this.auth.find(token);
    const owner = user ? { userId: user.id } : { playerId };
    return this.games.create(humanColor, opponent, owner);
  }

  @Post('move')
  @Throttle({ default: { limit: MOVE_PER_MINUTE, ttl: MINUTE_MS } })
  @HttpCode(200) // a move changes an existing game, it doesn't create anything: 200, not 201
  move(@Body() dto: MoveDto): Promise<GameView> {
    return this.games.play(dto.gameId, dto.row, dto.col);
  }

  @Post('undo')
  @HttpCode(200)
  undo(@Body() dto: GameIdDto): Promise<GameView> {
    return this.games.undo(dto.gameId);
  }

  @Post('exit')
  @HttpCode(204)
  exit(@Body() dto: GameIdDto): Promise<void> {
    return this.games.exit(dto.gameId);
  }

  @Post('hint')
  @Throttle({ default: { limit: ANALYSIS_PER_MINUTE, ttl: MINUTE_MS } })
  @HttpCode(200)
  hint(@Body() dto: GameIdDto): Promise<Hint> {
    return this.analysis.hint(dto.gameId);
  }

  @Post('try')
  @Throttle({ default: { limit: MOVE_PER_MINUTE, ttl: MINUTE_MS } })
  @HttpCode(200)
  tryMove(@Body() { gameId, step, moves }: TryDto): Promise<TryAnswer> {
    return this.tryout.answer(gameId, step, moves);
  }

  @Post('try/hint')
  @Throttle({ default: { limit: ANALYSIS_PER_MINUTE, ttl: MINUTE_MS } })
  @HttpCode(200)
  tryHint(@Body() { gameId, step, moves }: TryDto): Promise<Hint> {
    return this.tryout.hint(gameId, step, moves);
  }

  @Get('mine') // above ':id': Nest takes the first route that fits
  async mine(
    @SessionToken() token?: string,
    @PlayerId(new ParseUUIDPipe({ optional: true })) playerId?: string,
  ): Promise<GameSummary[]> {
    const user = await this.auth.find(token);
    if (user) return this.games.list({ userId: user.id });
    if (!playerId)
      throw new BadRequestException('Whose games? X-Player-Id is missing.');
    return this.games.list({ playerId });
  }

  @Get('record') // above ':id' too
  async record(@SessionToken() token?: string): Promise<LevelRecord[]> {
    const user = await this.auth.require(token);
    return this.games.record(user.id);
  }

  @Get(':id')
  get(@Param('id', new ParseUUIDPipe()) id: string): Promise<GameView> {
    return this.games.get(id);
  }

  @Get(':id/replay')
  replay(@Param('id', new ParseUUIDPipe()) id: string): Promise<Replay> {
    return this.games.replay(id);
  }

  @Get(':id/analysis/:moveNo')
  @Throttle({ default: { limit: ANALYSIS_PER_MINUTE, ttl: MINUTE_MS } })
  analyze(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Param('moveNo', ParseIntPipe) moveNo: number,
  ): Promise<Analysis> {
    return this.analysis.analyze(id, moveNo);
  }
}
