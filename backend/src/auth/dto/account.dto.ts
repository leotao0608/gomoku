import { IsString, Matches, MaxLength, MinLength } from 'class-validator';

/**
 * The bodies of the requests in auth.controller.ts. The messages are shown to the player.
 * The longest password: hashing a text of many megabytes would keep the server busy.
 */
const MIN = 8;
const MAX = 128;
const TOO_SHORT = { message: `The password needs at least ${MIN} characters.` };
const TOO_LONG = {
  message: `The password can have at most ${MAX} characters.`,
};

export class RegisterDto {
  @Matches(/^[A-Za-z0-9_-]{3,20}$/, {
    message: 'The username needs 3 to 20 letters, digits, "_" or "-".',
  })
  username!: string;

  @MinLength(MIN, TOO_SHORT)
  @MaxLength(MAX, TOO_LONG)
  password!: string;
}

/** Not the rules from above: a wrong name should simply be "wrong username or password". */
export class LoginDto {
  @IsString()
  @MaxLength(MAX)
  username!: string;

  @IsString()
  @MaxLength(MAX, TOO_LONG)
  password!: string;
}

export class ChangePasswordDto {
  @IsString()
  @MaxLength(MAX, TOO_LONG)
  password!: string;

  @MinLength(MIN, TOO_SHORT)
  @MaxLength(MAX, TOO_LONG)
  newPassword!: string;
}

export class DeleteAccountDto {
  @IsString()
  @MaxLength(MAX, TOO_LONG)
  password!: string;
}
