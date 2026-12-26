import { Body, Controller, Get, HttpCode, Post, Res } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import { MINUTE_MS, PASSWORD_PER_MINUTE } from '../rate-limit';
import type { User } from './auth.repository';
import { AuthService } from './auth.service';
import type { Login } from './auth.service';
import {
  ChangePasswordDto,
  DeleteAccountDto,
  LoginDto,
  RegisterDto,
} from './dto/account.dto';
import { clearSessionCookie, SessionToken, setSessionCookie } from './session';

/** Who is logged in? */
export interface Account {
  available: boolean; // false: this server has no accounts (no database)
  username: string | null; // null: a guest
  admin: boolean; // the site's owner: the page shows all messages. (Whether you may, the backend checks itself.)
}

/** Every request with a password: slow to check, and nobody should be able to try many of them. */
const PasswordLimit = () =>
  Throttle({ default: { limit: PASSWORD_PER_MINUTE, ttl: MINUTE_MS } });

/**
 * Accounts (all under /api, see src/setup.ts). The login itself is a cookie: session.ts
 *   GET  /api/auth/me                                  -> 200 Account
 *   POST /api/auth/register  {username, password}      -> 201 Account, logged in
 *   POST /api/auth/login     {username, password}      -> 200 Account, logged in
 *   POST /api/auth/logout                              -> 204
 *   POST /api/auth/password  {password, newPassword}   -> 204, all other browsers are logged out
 *   POST /api/auth/delete    {password}                -> 204, the account, its games and messages are gone
 * Errors: 400 name or password not allowed, 401 wrong login / not logged in, 403 wrong password,
 *   409 name taken, 429 too many tries, 503 no database
 */
@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Get('me')
  async me(@SessionToken() token?: string): Promise<Account> {
    return this.account(await this.auth.find(token));
  }

  @Post('register')
  @PasswordLimit()
  async register(
    @Body() dto: RegisterDto,
    @Res({ passthrough: true }) res: Response,
    @SessionToken() token?: string,
  ): Promise<Account> {
    const { username, password } = dto;
    return this.welcome(
      res,
      await this.auth.register(username, password, token),
    );
  }

  @Post('login')
  @PasswordLimit()
  @HttpCode(200)
  async login(
    @Body() dto: LoginDto,
    @Res({ passthrough: true }) res: Response,
    @SessionToken() token?: string,
  ): Promise<Account> {
    const { username, password } = dto;
    return this.welcome(res, await this.auth.login(username, password, token));
  }

  @Post('logout')
  @HttpCode(204)
  async logout(
    @Res({ passthrough: true }) res: Response,
    @SessionToken() token?: string,
  ): Promise<void> {
    await this.auth.logout(token);
    clearSessionCookie(res);
  }

  @Post('password')
  @PasswordLimit()
  @HttpCode(204)
  changePassword(
    @Body() dto: ChangePasswordDto,
    @SessionToken() token?: string,
  ): Promise<void> {
    return this.auth.changePassword(token, dto.password, dto.newPassword);
  }

  @Post('delete')
  @PasswordLimit()
  @HttpCode(204)
  async deleteAccount(
    @Body() dto: DeleteAccountDto,
    @Res({ passthrough: true }) res: Response,
    @SessionToken() token?: string,
  ): Promise<void> {
    await this.auth.deleteAccount(token, dto.password);
    clearSessionCookie(res);
  }

  private welcome(res: Response, { user, token }: Login): Account {
    setSessionCookie(res, token);
    return this.account(user);
  }

  private account(user: User | null): Account {
    return {
      available: this.auth.available,
      username: user?.username ?? null,
      admin: user?.admin ?? false,
    };
  }
}
