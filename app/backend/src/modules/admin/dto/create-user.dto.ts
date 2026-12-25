import { SingleLine } from '../../../common/single-line';
import { IsUsername } from '../../../common/username';
import { IsEmail, IsIn, IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';

/** An account created by an admin. There is no password: the user chooses one from the invite email. */
export class AdminCreateUserDto {
  @IsUsername()
  username!: string;

  @IsEmail()
  @IsNotEmpty()
  @MaxLength(255)
  email!: string;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  @SingleLine()
  name?: string;

  /** The language of the invite email and of the account's interface. */
  @IsOptional()
  @IsIn(['en', 'cs'])
  language?: string;
}
