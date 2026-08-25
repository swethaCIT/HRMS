import { IsEnum, IsOptional, IsString } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export enum SettlementStage {
  PROCESSING = 'PROCESSING',
  COMPLETE = 'COMPLETE',
}

export class ProcessSettlementDto {
  @ApiProperty({ enum: SettlementStage })
  @IsEnum(SettlementStage)
  stage: SettlementStage;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  paymentReference?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  paymentMethod?: string;
}
