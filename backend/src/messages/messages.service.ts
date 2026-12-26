import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { User } from '../auth/auth.repository';
import { reason } from '../reason';
import { NewMessageDto } from './dto/message.dto';
import { MessagesRepository } from './messages.repository';
import type {
  ConversationInfo,
  ConversationSummary,
  Message,
} from './messages.repository';

export interface Conversation extends ConversationInfo {
  messages: Message[]; // the oldest first
}

const NOT_FOUND = 'There is no such conversation.';
const DOWN =
  'Messages are unavailable right now. Please try again in a moment.';

/**
 * Messages between the visitors and the site's owner. Everybody can write, guests too; reading and
 * answering here needs an account. Visitors can't write to each other.
 */
@Injectable()
export class MessagesService {
  private readonly logger = new Logger(MessagesService.name);

  constructor(private readonly messages: MessagesRepository) {}

  /** "Contact us" or "Report a bug". */
  async send(dto: NewMessageDto, sender: User | null): Promise<void> {
    const { kind, text } = dto;
    const bug = kind === 'bug';
    await this.run('saving a message failed', () =>
      this.messages.insertConversation({
        id: randomUUID(),
        kind,
        userId: sender?.id ?? null,
        name: dto.name ?? null,
        email: dto.email ?? null,
        category: (bug && dto.category) || null,
        details: (bug && dto.details) || null,
        text,
      }),
    );
  }

  list(reader: User): Promise<ConversationSummary[]> {
    return this.run('listing the messages failed', () =>
      this.messages.findConversations(reader),
    );
  }

  /** One conversation. What the other side wrote in it counts as read from now on. */
  open(id: string, reader: User): Promise<Conversation> {
    return this.run('opening a conversation failed', async () => {
      const info = await this.find(id, reader);
      const messages = await this.messages.findMessages(id);
      const last = messages.at(-1);
      if (last) await this.messages.markRead(id, reader.admin, last.id);
      return { ...info, messages };
    });
  }

  /** Answer, and get the conversation with everything that is new in it. */
  async reply(id: string, text: string, writer: User): Promise<Conversation> {
    await this.run('answering failed', async () => {
      const { username } = await this.find(id, writer);
      if (!username)
        throw new BadRequestException(
          'This was written by a guest, who can only be answered by email.',
        );
      await this.messages.insertReply(id, writer.admin, text);
    });
    return this.open(id, writer);
  }

  async setDone(id: string, done: boolean, user: User): Promise<void> {
    if (!user.admin)
      throw new ForbiddenException("Only the site's owner can do this.");
    await this.run('changing a conversation failed', async () => {
      if (!(await this.messages.setDone(id, done)))
        throw new NotFoundException(NOT_FOUND);
    });
  }

  countUnread(reader: User): Promise<number> {
    return this.run('counting the messages failed', () =>
      this.messages.countUnread(reader),
    );
  }

  // ---------- helpers ----------

  /** Somebody else's conversation gets the same 404 as one that doesn't exist: that it exists is private too. */
  private async find(id: string, reader: User): Promise<ConversationInfo> {
    const info = await this.messages.findConversation(id, reader);
    if (!info) throw new NotFoundException(NOT_FOUND);
    return info;
  }

  /** Our own errors (400, 404, ...) go to the visitor; anything else is a broken database -> 503. */
  private async run<T>(what: string, work: () => Promise<T>): Promise<T> {
    if (!this.messages.enabled) throw new ServiceUnavailableException(DOWN);
    try {
      return await work();
    } catch (e) {
      if (e instanceof HttpException) throw e;
      this.logger.error(`${what}: ${reason(e)}`);
      throw new ServiceUnavailableException(DOWN);
    }
  }
}
