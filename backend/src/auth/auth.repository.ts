import { Injectable } from '@nestjs/common';
import { DatabaseService } from '../database/database.service';

/** Someone who is logged in. */
export interface User {
  id: string;
  username: string;
  admin: boolean; // the site's owner, who reads the messages
}

/** A user with what is needed to check the password. Never leaves the backend. */
export interface StoredUser extends User {
  passwordHash: string;
}

/** The values: $1 = id, $2 = username, $3 = the hash of the password. */
const INSERT_USER = `
  INSERT INTO users (id, username, password_hash) VALUES ($1, $2, $3)
`;

/** The user with this name; "Leo" also finds "leo". The value: $1 = username. */
const FIND_USER = `
  SELECT id, username, is_admin, password_hash FROM users WHERE lower(username) = lower($1)
`;

/** The values: $1 = user id, $2 = the hash of the new password. */
const SET_PASSWORD = `
  UPDATE users SET password_hash = $2 WHERE id = $1
`;

/** Delete an account. Its sessions, games and stones go with it (ON DELETE CASCADE). The value: $1 = user id. */
const DELETE_USER = `
  DELETE FROM users WHERE id = $1
`;

/** A new login. The values: $1 = the hash of the token, $2 = user id, $3 = valid for how many days. */
const INSERT_SESSION = `
  INSERT INTO sessions (token_hash, user_id, expires_at)
  VALUES ($1, $2, now() + make_interval(days => $3))
`;

/**
 * Who is logged in with this token? A JOIN puts two tables next to each other: every session together
 * with the user whose id it has. The value: $1 = the hash of the token.
 */
const FIND_SESSION = `
  SELECT users.id, users.username, users.is_admin FROM sessions
  JOIN users ON users.id = sessions.user_id
  WHERE sessions.token_hash = $1 AND sessions.expires_at > now()
`;

/** Log out. The value: $1 = the hash of the token. */
const DELETE_SESSION = `
  DELETE FROM sessions WHERE token_hash = $1
`;

/** Log out everywhere else. The values: $1 = user id, $2 = the hash of the token that stays. */
const DELETE_OTHER_SESSIONS = `
  DELETE FROM sessions WHERE user_id = $1 AND token_hash <> $2
`;

/** Tidy up: logins that have run out. */
const DELETE_EXPIRED_SESSIONS = `
  DELETE FROM sessions WHERE expires_at <= now()
`;

interface UserRow {
  id: string;
  username: string;
  is_admin: boolean;
}
const toUser = ({ id, username, is_admin }: UserRow): User => ({
  id,
  username,
  admin: is_admin,
});

/** All the SQL about accounts (the SQL about games: ../game/game.repository.ts). */
@Injectable()
export class AuthRepository {
  constructor(private readonly db: DatabaseService) {}

  /** Without a database there are no accounts. */
  get enabled(): boolean {
    return this.db.enabled;
  }

  /** A normal account, never the owner's. false: this name is already taken. */
  async insertUser(user: Omit<StoredUser, 'admin'>): Promise<boolean> {
    try {
      const { id, username, passwordHash } = user;
      await this.db.query(INSERT_USER, [id, username, passwordHash]);
      return true;
    } catch (e) {
      // the unique index refuses it. (Asking "is it free?" first would leave a gap for a second request.)
      const { code, constraint } = e as { code?: string; constraint?: string };
      if (code === '23505' && constraint === 'users_username_key') return false;
      throw e;
    }
  }

  async findUser(username: string): Promise<StoredUser | null> {
    const [row] = await this.db.query<{
      id: string;
      username: string;
      is_admin: boolean;
      password_hash: string;
    }>(FIND_USER, [username]);
    return row ? { ...toUser(row), passwordHash: row.password_hash } : null;
  }

  async deleteUser(userId: string): Promise<void> {
    await this.db.query(DELETE_USER, [userId]);
  }

  /** The new password, and every other browser is logged out: both, or (if one fails) neither. */
  async setPassword(
    userId: string,
    passwordHash: string,
    keepTokenHash: string,
  ): Promise<void> {
    await this.db.transaction(async (client) => {
      await client.query(SET_PASSWORD, [userId, passwordHash]);
      await client.query(DELETE_OTHER_SESSIONS, [userId, keepTokenHash]);
    });
  }

  async insertSession(
    tokenHash: string,
    userId: string,
    days: number,
  ): Promise<void> {
    await this.db.query(DELETE_EXPIRED_SESSIONS);
    await this.db.query(INSERT_SESSION, [tokenHash, userId, days]);
  }

  async findSession(tokenHash: string): Promise<User | null> {
    const [row] = await this.db.query<UserRow>(FIND_SESSION, [tokenHash]);
    return row ? toUser(row) : null;
  }

  async deleteSession(tokenHash: string): Promise<void> {
    await this.db.query(DELETE_SESSION, [tokenHash]);
  }
}
