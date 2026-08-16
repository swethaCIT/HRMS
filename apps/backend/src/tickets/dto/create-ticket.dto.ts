import { IsNotEmpty, IsOptional, IsString } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class CreateTicketDto {
  @ApiProperty() @IsString() @IsNotEmpty() subject: string;
  @ApiProperty() @IsString() @IsNotEmpty() dept: string;
  @ApiProperty() @IsString() @IsNotEmpty() category: string;
  @ApiProperty() @IsString() @IsNotEmpty() subCategory: string;
  @ApiPropertyOptional() @IsOptional() @IsString() priority?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() description?: string;

  // Both were collected by the mobile form and shown back in its review step,
  // then dropped from the request — the DTO had no field for them and the
  // global ValidationPipe strips (and with forbidNonWhitelisted, rejects)
  // anything unlisted. They are stored now so the raiser's answers survive.
  @ApiPropertyOptional({
    description: 'Where the raiser was working: Office / WFH / Hybrid.',
  })
  @IsOptional()
  @IsString()
  workMode?: string;

  @ApiPropertyOptional({
    description:
      'Names the raiser asked to be kept in the loop, comma-separated.',
  })
  @IsOptional()
  @IsString()
  notifyTo?: string;
}
