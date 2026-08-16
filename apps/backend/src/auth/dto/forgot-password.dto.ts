import { IsEmail, IsNotEmpty } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

/**
 * Replaces a raw `@Body('email')` primitive. Without a DTO class the global
 * ValidationPipe has no schema to enforce, so an empty body arrived as
 * `undefined` and 500'd on an unauthenticated endpoint instead of returning a
 * 400. Same fix as GeneratePayrollDto.
 */
export class ForgotPasswordDto {
  @ApiProperty({ example: 'someone@company.com' })
  @IsEmail({}, { message: 'A valid email address is required.' })
  @IsNotEmpty()
  email: string;
}
