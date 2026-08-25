import { IsEnum, IsNumber, IsOptional, IsString, Min } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export enum ClaimDecisionAction {
  APPROVE = 'APPROVE',
  PARTIALLY_APPROVE = 'PARTIALLY_APPROVE',
  REJECT = 'REJECT',
  REQUEST_REVISION = 'REQUEST_REVISION',
}

export class DecideClaimDto {
  @ApiProperty({ enum: ClaimDecisionAction })
  @IsEnum(ClaimDecisionAction)
  action: ClaimDecisionAction;

  /** Required for PARTIALLY_APPROVE — must be less than the claimed amount. */
  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  @Min(0.01)
  approvedAmount?: number;

  /** Required for PARTIALLY_APPROVE, REJECT and REQUEST_REVISION. */
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  reason?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  comments?: string;
}
