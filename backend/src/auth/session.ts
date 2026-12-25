import { createHash, randomBytes } from 'node:crypto';
import { createParamDecorator } from '@nestjs/common';
import type { ExecutionContext } from '@nestjs/common';
import type { CookieOptions, Request, Response } from 'express';

/**
 * Staying logged in: after a login the browser gets a random token in a COOKIE, and sends it back with
 * every request by itself. The table `sessions` knows which token belongs to which user.
 *   httpOnly        JavaScript on the page can't read it, so an injected script can't steal it
 *   sameSite: lax   other websites can't make your browser send it with a POST (against "CSRF")
 *   secure          only over https (not on the laptop, which has only http)
 */
export const SESSION_COOKIE = 'gomoku_session';
export const SESSION_DAYS = 30; // then you have to log in again

const TOKEN = /^[A-Za-z0-9_-]{43}$/; // 32 random bytes as text

export const newToken = (): string => randomBytes(32).toString('base64url');

/** What the database stores instead of the token. No salt or slow hash: nobody can guess 32 random bytes. */
export const hashToken = (token: string): string =>
  createHash('sha256').update(token).digest('hex');

/** The token in a Cookie header like "a=1; gomoku_session=...; b=2", if there is one. */
export function readToken(cookies: string | undefined): string | undefined {
  for (const cookie of (cookies ?? '').split(';')) {
    const [name, value] = cookie.trim().split('=');
    if (name === SESSION_COOKIE && TOKEN.test(value ?? '')) return value;
  }
  return undefined;
}

/** For a parameter of a controller method: the token of this request, if the browser sent one. */
export const SessionToken = createParamDecorator(
  (_: unknown, context: ExecutionContext) =>
    readToken(context.switchToHttp().getRequest<Request>().headers.cookie),
);

// req.secure: did the browser use https? Behind Caddy that's in X-Forwarded-Proto (setup.ts, 'trust proxy')
const options = (res: Response): CookieOptions => ({
  httpOnly: true,
  sameSite: 'lax',
  secure: res.req.secure,
  path: '/api', // the page itself doesn't need it
});

export function setSessionCookie(res: Response, token: string): void {
  const maxAge = SESSION_DAYS * 24 * 60 * 60 * 1000;
  res.cookie(SESSION_COOKIE, token, { ...options(res), maxAge });
}

export function clearSessionCookie(res: Response): void {
  res.clearCookie(SESSION_COOKIE, options(res));
}
