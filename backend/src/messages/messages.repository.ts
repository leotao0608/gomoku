import { Injectable } from '@nestjs/common';
import type { User } from '../auth/auth.repository';
import { DatabaseService } from '../database/database.service';

// the same words as in the CHECKs of 007_create_conversations.sql
export const KINDS = ['contact', 'bug'] as const;
export const CATEGORIES = [
  'ai_behavior',
  'ui',
  'performance',
  'suggestion',
  'other',
] as const;
export type Kind = (typeof KINDS)[number];
export type Category = (typeof CATEGORIES)[number];

/** What somebody wrote with "Contact us" or "Report a bug". */
export interface NewConversation {
  id: string;
  kind: Kind;
  userId: string | null; // null: a guest
  name: string | null;
  email: string | null;
  category: Category | null; // only for bugs
  details: string | null;
  text: string;
}

/** One line of the list. */
export interface ConversationSummary {
  id: string;
  kind: Kind;
  category: Category | null;
  name: string | null;
  username: string | null; // null: a guest
  done: boolean;
  unread: boolean; // is there something you haven't read?
  lastText: string; // how the newest message begins
  lastAt: Date;
}

/** One conversation, without its messages. */
export interface ConversationInfo {
  id: string;
  kind: Kind;
  category: Category | null;
  name: string | null;
  email: string | null;
  username: string | null; // null: a guest
  details: string | null;
  done: boolean;
  createdAt: Date;
}

export interface Message {
  id: number;
  fromAdmin: boolean;
  text: string;
  createdAt: Date;
}

/** The values: $1 = id, $2 = kind, $3 = user id, $4 = name, $5 = email, $6 = category, $7 = details. */
const INSERT_CONVERSATION = `
  INSERT INTO conversations (id, kind, user_id, name, email, category, details)
  VALUES ($1, $2, $3, $4, $5, $6, $7)
`;

/** The values: $1 = conversation id, $2 = does the owner write?, $3 = the text. */
const INSERT_MESSAGE = `
  INSERT INTO messages (conversation_id, from_admin, body) VALUES ($1, $2, $3)
`;

/**
 * The conversations somebody may see: the owner all of them, everybody else only their own. That is the
 * condition "c.user_id = $1 OR $2", here and in the queries below.
 *
 * LATERAL runs the small query for every conversation: it finds the newest message of that one.
 * LEFT JOIN also keeps the conversations of guests, who have no row in users (a JOIN would drop them).
 * The owner sees the open ones first. The values: $1 = user id, $2 = is it the owner?
 */
const FIND_CONVERSATIONS = `
  SELECT c.id, c.kind, c.category, c.name, u.username, c.done,
         last.text AS "lastText", last.created_at AS "lastAt",
         EXISTS (
           SELECT FROM messages m
           WHERE m.conversation_id = c.id AND m.from_admin <> $2 AND m.read_at IS NULL
         ) AS unread
  FROM conversations c
  LEFT JOIN users u ON u.id = c.user_id
  JOIN LATERAL (
    SELECT m.id, left(m.body, 120) AS text, m.created_at FROM messages m
    WHERE m.conversation_id = c.id
    ORDER BY m.id DESC LIMIT 1
  ) last ON true
  WHERE c.user_id = $1 OR $2
  ORDER BY ($2 AND c.done), last.id DESC
  LIMIT 100
`;

/** One conversation, if this person may see it. The values: $1 = its id, $2 = user id, $3 = is it the owner? */
const FIND_CONVERSATION = `
  SELECT c.id, c.kind, c.category, c.name, c.email, u.username, c.details, c.done,
         c.created_at AS "createdAt"
  FROM conversations c
  LEFT JOIN users u ON u.id = c.user_id
  WHERE c.id = $1 AND (c.user_id = $2 OR $3)
`;

/** The value: $1 = conversation id. */
const FIND_MESSAGES = `
  SELECT id, from_admin AS "fromAdmin", body AS text, created_at AS "createdAt" FROM messages
  WHERE conversation_id = $1 ORDER BY id
`;

/**
 * What the other side wrote is read now. Only up to the newest message that was shown: another one may
 * have come in since. The values: $1 = conversation id, $2 = does the owner read?, $3 = id of that message.
 */
const MARK_READ = `
  UPDATE messages SET read_at = now()
  WHERE conversation_id = $1 AND from_admin <> $2 AND id <= $3 AND read_at IS NULL
`;

/** In how many conversations is something new? The values: $1 = user id, $2 = is it the owner? */
const COUNT_UNREAD = `
  SELECT count(DISTINCT m.conversation_id)::integer AS unread FROM messages m
  JOIN conversations c ON c.id = m.conversation_id
  WHERE m.read_at IS NULL AND m.from_admin <> $2 AND (c.user_id = $1 OR $2)
`;

/** The values: $1 = conversation id, $2 = done? */
const SET_DONE = `
  UPDATE conversations SET done = $2 WHERE id = $1 RETURNING id
`;

/** All the SQL about messages to the site's owner. */
@Injectable()
export class MessagesRepository {
  constructor(private readonly db: DatabaseService) {}

  get enabled(): boolean {
    return this.db.enabled;
  }

  /** A new conversation with its first message: both, or (if one fails) neither. */
  async insertConversation(c: NewConversation): Promise<void> {
    await this.db.transaction(async (client) => {
      await client.query(INSERT_CONVERSATION, [
        c.id,
        c.kind,
        c.userId,
        c.name,
        c.email,
        c.category,
        c.details,
      ]);
      await client.query(INSERT_MESSAGE, [c.id, false, c.text]);
    });
  }

  /** Another message. If the visitor writes again, the conversation is open again. */
  async insertReply(
    id: string,
    fromAdmin: boolean,
    text: string,
  ): Promise<void> {
    await this.db.transaction(async (client) => {
      await client.query(INSERT_MESSAGE, [id, fromAdmin, text]);
      if (!fromAdmin) await client.query(SET_DONE, [id, false]);
    });
  }

  findConversations(reader: User): Promise<ConversationSummary[]> {
    return this.db.query<ConversationSummary>(FIND_CONVERSATIONS, [
      reader.id,
      reader.admin,
    ]);
  }

  /** null: there is none with this id, or it belongs to somebody else. */
  async findConversation(
    id: string,
    reader: User,
  ): Promise<ConversationInfo | null> {
    const [row] = await this.db.query<ConversationInfo>(FIND_CONVERSATION, [
      id,
      reader.id,
      reader.admin,
    ]);
    return row ?? null;
  }

  findMessages(id: string): Promise<Message[]> {
    return this.db.query<Message>(FIND_MESSAGES, [id]);
  }

  async markRead(
    id: string,
    byAdmin: boolean,
    lastMessage: number,
  ): Promise<void> {
    await this.db.query(MARK_READ, [id, byAdmin, lastMessage]);
  }

  async countUnread(reader: User): Promise<number> {
    const [row] = await this.db.query<{ unread: number }>(COUNT_UNREAD, [
      reader.id,
      reader.admin,
    ]);
    return row.unread;
  }

  /** false: there is no conversation with this id. */
  async setDone(id: string, done: boolean): Promise<boolean> {
    return (await this.db.query(SET_DONE, [id, done])).length > 0;
  }
}
