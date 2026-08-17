import { IsNotEmpty, IsString, MaxLength } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

/**
 * Both fields are DTO-validated rather than taken as raw @Body() primitives.
 * This endpoint is public and unauthenticated — exactly the shape that made
 * the password-reset endpoints return 500 on an empty body before
 * 01ea85b added schemas to them.
 */
export class PortalLoginDto {
  @ApiProperty({
    description:
      'The onboarding reference from the welcome email, e.g. OBN-20260816-A3F91C',
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(40)
  loginId: string;

  @ApiProperty({ description: 'Password from the welcome email' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  password: string;
}
