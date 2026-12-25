import { createParamDecorator } from '@nestjs/common';
import type { ExecutionContext } from '@nestjs/common';
import type { Request } from 'express';

/**
 * Who is playing, if nobody is signed in? Each browser makes up a random id
 * (frontend/app/composables/player.ts) and sends it in the header X-Player-Id. It is not part of the
 * address, because addresses end up in log files, and whoever knows an id can see its games.
 *
 * For a parameter of a controller method: @PlayerId(new ParseUUIDPipe()) playerId: string
 */
export const PlayerId = createParamDecorator(
  (_: unknown, context: ExecutionContext) =>
    context.switchToHttp().getRequest<Request>().header('x-player-id'),
);
