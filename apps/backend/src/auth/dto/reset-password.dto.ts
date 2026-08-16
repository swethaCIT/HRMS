import {
  IsEmail,
  IsNotEmpty,
  IsString,
  Length,
  MinLength,
} from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

/**
 * Replaces raw `@Body('field')` primitives on the password-reset endpoint.
 *
 * Two problems that fixes. An empty body 500'd rather than returning 400, on an
 * endpoint reachable without any token. And more importantly the new password
 * was never validated: registration enforces MinLength(8) through
 * CreateUserDto, but this path went straight to setPassword(), so the whole
 * password policy could be sidestepped by going forgot-password ->
 * reset-password and choosing a one-character password.
 */
export class ResetPasswordDto {
  @ApiProperty({ example: 'someone@company.com' })
  @IsEmail({}, { message: 'A valid email address is required.' })
  @IsNotEmpty()
  email: string;

  /** The 6-digit code emailed by /auth/forgot-password. */
  @ApiProperty({ example: '123456' })
  @IsString()
  @Length(6, 6, { message: 'The reset code is 6 digits.' })
  otp: string;

  /** Must satisfy the same minimum as registration — see CreateUserDto. */
  @ApiProperty({ minLength: 8 })
  @IsString()
  @MinLength(8, { message: 'Password must be at least 8 characters.' })
  password: string;
}
