import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  Injectable,
  Logger,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { reason } from '../reason';
import { AuthRepository } from './auth.repository';
import type { StoredUser, User } from './auth.repository';
import { checkPassword, hashPassword } from './password';
import { hashToken, newToken, SESSION_DAYS } from './session';

/** After a login: who you are, and the token for the cookie. */
export interface Login {
  user: User;
  token: string;
}

// the same text for an unknown name and a wrong password: it must not tell which names exist
const WRONG_LOGIN = 'Wrong username or password.';
const WRONG_PASSWORD = 'The password is wrong.';
const NOT_LOGGED_IN = 'You are not signed in any more. Please sign in again.';
const NO_ACCOUNTS = 'This server has no accounts.';
const DOWN =
  'Accounts are unavailable right now. Please try again in a moment.';

/** Accounts: register, log in, log out, change the password, delete the account. */
@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);
  private nobody: Promise<string> | null = null; // see login()

  constructor(private readonly accounts: AuthRepository) {}

  /** Does this server have accounts? Not without a database. */
  get available(): boolean {
    return this.accounts.enabled;
  }

  async register(
    username: string,
    password: string,
    oldToken?: string,
  ): Promise<Login> {
    this.checkNewPassword(username, password);
    return this.run('registering failed', async () => {
      const passwordHash = await hashPassword(password);
      const id = randomUUID();
      if (!(await this.accounts.insertUser({ id, username, passwordHash })))
        throw new ConflictException('This username is already taken.');
      return this.startSession({ id, username, admin: false }, oldToken);
    });
  }

  async login(
    username: string,
    password: string,
    oldToken?: string,
  ): Promise<Login> {
    return this.run('logging in failed', async () => {
      const user = await this.accounts.findUser(username);
      // Unknown name: check the password against a made-up hash all the same. Otherwise the quick answer
      // would give away that this name doesn't exist.
      this.nobody ??= hashPassword(randomUUID());
      const hash = user?.passwordHash ?? (await this.nobody);
      const correct = await checkPassword(password, hash);
      if (!user || !correct) throw new UnauthorizedException(WRONG_LOGIN);
      return this.startSession(user, oldToken);
    });
  }

  async logout(token: string | undefined): Promise<void> {
    if (!token || !this.available) return;
    await this.run('logging out failed', () =>
      this.accounts.deleteSession(hashToken(token)),
    );
  }

  /** Who sent this request? null: a guest. */
  async find(token: string | undefined): Promise<User | null> {
    if (!token || !this.available) return null;
    return this.run('looking up a login failed', () =>
      this.accounts.findSession(hashToken(token)),
    );
  }

  /** Who sent this request? A guest gets 401. */
  async require(token: string | undefined): Promise<User> {
    const user = await this.find(token);
    if (!user) throw new UnauthorizedException(NOT_LOGGED_IN);
    return user;
  }

  /** A new password. Every other browser is logged out: maybe someone knew the old one. */
  async changePassword(
    token: string | undefined,
    password: string,
    newPassword: string,
  ): Promise<void> {
    const user = await this.withPassword(token, password);
    this.checkNewPassword(user.username, newPassword);
    await this.run('changing a password failed', async () => {
      const hash = await hashPassword(newPassword);
      await this.accounts.setPassword(user.id, hash, hashToken(token!));
    });
  }

  /** Delete the account with all its games and messages. There is no way back. */
  async deleteAccount(
    token: string | undefined,
    password: string,
  ): Promise<void> {
    const user = await this.withPassword(token, password);
    await this.run('deleting an account failed', () =>
      this.accounts.deleteUser(user.id),
    );
  }

  // ---------- helpers ----------

  /** The user of this request, who also has to know the password (403 if it's wrong). */
  private async withPassword(
    token: string | undefined,
    password: string,
  ): Promise<StoredUser> {
    const { username } = await this.require(token);
    return this.run('checking a password failed', async () => {
      const user = await this.accounts.findUser(username);
      if (!user) throw new UnauthorizedException(NOT_LOGGED_IN); // deleted just now
      if (!(await checkPassword(password, user.passwordHash)))
        throw new ForbiddenException(WRONG_PASSWORD);
      return user;
    });
  }

  private checkNewPassword(username: string, password: string): void {
    if (password.toLowerCase() === username.toLowerCase())
      throw new BadRequestException(
        'The password must be different from the username.',
      );
  }

  /** A new token for every login. The one this browser had before stops working. */
  private async startSession(
    { id, username, admin }: User,
    oldToken?: string,
  ): Promise<Login> {
    if (oldToken) await this.accounts.deleteSession(hashToken(oldToken));
    const token = newToken();
    await this.accounts.insertSession(hashToken(token), id, SESSION_DAYS);
    return { user: { id, username, admin }, token };
  }

  /** Our own errors (401, 409, ...) go to the player; anything else is a broken database -> 503. */
  private async run<T>(what: string, work: () => Promise<T>): Promise<T> {
    if (!this.available) throw new ServiceUnavailableException(NO_ACCOUNTS);
    try {
      return await work();
    } catch (e) {
      if (e instanceof HttpException) throw e;
      this.logger.error(`${what}: ${reason(e)}`);
      throw new ServiceUnavailableException(DOWN);
    }
  }
}
