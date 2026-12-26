import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsEmail,
  IsIn,
  IsOptional,
  Length,
  ValidateIf,
} from 'class-validator';
import { CATEGORIES, KINDS } from '../messages.repository';
import type { Category, Kind } from '../messages.repository';

/** The bodies of the requests in messages.controller.ts. The error messages are shown to the visitor. */
// the page has the same limits: frontend/app/composables/useContact.ts
const NAME_MAX = 80;
const TEXT_MAX = 2000;

/** Without spaces around it, and an empty field counts as not filled in. (PostgreSQL can't store \0.) */
const Clean = () =>
  Transform(({ value }: { value: unknown }) =>
    typeof value === 'string'
      ? value.replaceAll('\0', '').trim() || undefined
      : value,
  );

/** "Contact us" needs a name and an email address, a bug report doesn't: checked there only if given. */
const NeededForContact = (field: 'name' | 'email') =>
  ValidateIf(
    (dto: NewMessageDto) => dto.kind === 'contact' || dto[field] !== undefined,
  );

const TEXT_RULE = {
  message: `Please write a message (at most ${TEXT_MAX} characters).`,
};

export class NewMessageDto {
  @IsIn(KINDS)
  kind!: Kind;

  @Clean()
  @NeededForContact('name')
  @Length(1, NAME_MAX, {
    message: `Please enter your name (at most ${NAME_MAX} characters).`,
  })
  name?: string;

  @Clean()
  @NeededForContact('email')
  @IsEmail({}, { message: 'Please enter a valid email address.' })
  email?: string;

  @ValidateIf((dto: NewMessageDto) => dto.kind === 'bug')
  @IsIn(CATEGORIES, { message: 'Please select a category.' })
  category?: Category;

  @Clean()
  @Length(1, TEXT_MAX, TEXT_RULE)
  text!: string;

  /** For bugs: the browser, the size of the window, the game. The page fills it in, not the visitor. */
  @Clean()
  @IsOptional()
  @Length(1, 500)
  details?: string;
}

export class ReplyDto {
  @Clean()
  @Length(1, TEXT_MAX, TEXT_RULE)
  text!: string;
}

export class DoneDto {
  @IsBoolean()
  done!: boolean;
}
