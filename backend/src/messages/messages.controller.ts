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
import { AuthService } from '../auth/auth.service';
import { SessionToken } from '../auth/session';
import {
  MESSAGES_PER_MINUTE,
  MINUTE_MS,
  REPLIES_PER_MINUTE,
} from '../rate-limit';
import { DoneDto, NewMessageDto, ReplyDto } from './dto/message.dto';
import type { ConversationSummary } from './messages.repository';
import { MessagesService } from './messages.service';
import type { Conversation } from './messages.service';

/**
 * Messages to the site's owner, and the answers (all under /api, see src/setup.ts)
 *   POST /api/messages            {kind, name, email, category, text, details}  -> 204; guests can write too
 *   GET  /api/messages            -> 200 ConversationSummary[]: your own, or all of them for the owner
 *   GET  /api/messages/unread     -> 200 {unread}: in how many conversations is something new?
 *   POST /api/messages/:id/open   -> 200 Conversation, and what is new in it counts as read
 *   POST /api/messages/:id/reply  {text}  -> 200 Conversation
 *   POST /api/messages/:id/done   {done}  -> 204, only for the owner
 * Errors: 400 a field is missing or wrong, 401 not logged in, 403 not the owner, 404 no such conversation
 *   (or not yours), 429 too many messages, 503 no database
 */
@Controller('messages')
export class MessagesController {
  constructor(
    private readonly messages: MessagesService,
    private readonly auth: AuthService,
  ) {}

  @Post()
  @Throttle({ default: { limit: MESSAGES_PER_MINUTE, ttl: MINUTE_MS } })
  @HttpCode(204)
  async send(
    @Body() dto: NewMessageDto,
    @SessionToken() token?: string,
  ): Promise<void> {
    await this.messages.send(dto, await this.auth.find(token));
  }

  @Get()
  async list(@SessionToken() token?: string): Promise<ConversationSummary[]> {
    return this.messages.list(await this.auth.require(token));
  }

  @Get('unread')
  async unread(@SessionToken() token?: string): Promise<{ unread: number }> {
    const user = await this.auth.require(token);
    return { unread: await this.messages.countUnread(user) };
  }

  @Post(':id/open')
  @HttpCode(200)
  async open(
    @Param('id', ParseUUIDPipe) id: string,
    @SessionToken() token?: string,
  ): Promise<Conversation> {
    return this.messages.open(id, await this.auth.require(token));
  }

  @Post(':id/reply')
  @Throttle({ default: { limit: REPLIES_PER_MINUTE, ttl: MINUTE_MS } })
  @HttpCode(200)
  async reply(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReplyDto,
    @SessionToken() token?: string,
  ): Promise<Conversation> {
    return this.messages.reply(id, dto.text, await this.auth.require(token));
  }

  @Post(':id/done')
  @HttpCode(204)
  async done(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: DoneDto,
    @SessionToken() token?: string,
  ): Promise<void> {
    await this.messages.setDone(id, dto.done, await this.auth.require(token));
  }
}
