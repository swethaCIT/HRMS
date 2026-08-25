import { IsNumber, IsObject, IsOptional, IsString, Min } from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';

/**
 * Resubmitting a REVISION_REQUIRED claim. Deliberately excludes expenseDate,
 * categoryId, and anything policy-snapshot related — those are immutable
 * once submitted (changing them could invalidate the locked policy/benefit
 * period), so only amount and the free-form fields/notes may change here.
 */
export class ReviseClaimDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  @Min(0.01)
  claimedAmount?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  businessPurpose?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  notes?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  fields?: Record<string, any>;
}
