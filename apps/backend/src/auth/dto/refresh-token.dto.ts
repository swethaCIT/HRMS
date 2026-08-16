import { IsNotEmpty, IsString } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class RefreshTokenDto {
  @ApiProperty({ description: 'The refresh_token returned by /auth/login' })
  @IsString()
  @IsNotEmpty()
  refresh_token: string;
}
