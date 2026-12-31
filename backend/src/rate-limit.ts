import { ThrottlerModule } from '@nestjs/throttler';

/**
 * Rate limiting ("限流"): each client IP may only send so many requests per minute. One more gets
 * 429 Too Many Requests, before any work is done (the AI never sees it). It stops one person or bot from
 * keeping the AI (and the one CPU) busy for everybody else.
 *
 * The limits, per IP and per minute. A person playing fast makes ~20 moves a minute; a whole school
 * behind one IP (NAT) shares one budget, so they're not too tight:
 *   POST /api/game/create   CREATE_PER_MINUTE  (on the controller method)
 *   POST /api/game/move     MOVE_PER_MINUTE    (each one is an AI search, ~0.5-1.5 s of CPU)
 *   POST /api/game/try      MOVE_PER_MINUTE    (the same)
 *   POST /api/game/hint     ANALYSIS_PER_MINUTE (one long AI search), .../try/hint the same
 *   GET .../analysis/:move  ANALYSIS_PER_MINUTE (one or two AI searches)
 *   POST /api/auth/...      PASSWORD_PER_MINUTE (requests with a password: nobody should try many)
 *   POST /api/messages      MESSAGES_PER_MINUTE, .../reply REPLIES_PER_MINUTE (against spam)
 *   everything else         OTHER_PER_MINUTE   (no AI search: cheap)
 *   GET /api/health         no limit (Docker asks it every 30 s)
 *
 * RATE_LIMITS=off turns it off, for load tests (tools/load_test.mjs plays many games from ONE address).
 *
 * The counts live in this process's memory: fine for one backend; several would need a shared store.
 * Which IP? See 'trust proxy' in setup.ts.
 */
export const MINUTE_MS = 60_000;
export const CREATE_PER_MINUTE = 15;
export const MOVE_PER_MINUTE = 40;
export const ANALYSIS_PER_MINUTE = 30;
export const PASSWORD_PER_MINUTE = 10;
export const MESSAGES_PER_MINUTE = 5;
export const REPLIES_PER_MINUTE = 20;
export const OTHER_PER_MINUTE = 120;

export const rateLimitModule = ThrottlerModule.forRoot({
  throttlers: [{ ttl: MINUTE_MS, limit: OTHER_PER_MINUTE }],
  skipIf: () => process.env.RATE_LIMITS === 'off', // read on each request, so tests can switch it
  errorMessage:
    'Too many requests from your address. Please wait a minute and try again.',
});
