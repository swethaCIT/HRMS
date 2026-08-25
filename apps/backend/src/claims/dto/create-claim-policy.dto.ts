import {
  IsArray,
  IsBoolean,
  IsDateString,
  IsEnum,
  IsNotEmpty,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  Min,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  CtcImpact,
  FinancialTreatment,
  LimitResetBasis,
  LimitResetCycle,
  PayrollTreatment,
  SettlementType,
} from '../entities/claim.enums';
import type {
  DuplicateRuleConfig,
  FrequencyLimitConfig,
} from '../entities/claim.enums';

export class CreateClaimPolicyDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  categoryId: string;

  @ApiProperty()
  @IsDateString()
  effectiveFrom: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  effectiveTo?: string;

  @ApiProperty({ enum: FinancialTreatment })
  @IsEnum(FinancialTreatment)
  financialTreatment: FinancialTreatment;

  @ApiProperty({ enum: CtcImpact })
  @IsEnum(CtcImpact)
  ctcImpact: CtcImpact;

  @ApiProperty({ enum: PayrollTreatment })
  @IsEnum(PayrollTreatment)
  payrollTreatment: PayrollTreatment;

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  eligibilityRules?: Record<string, any>;

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  @Min(0)
  amountLimit?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  frequencyLimit?: FrequencyLimitConfig;

  @ApiPropertyOptional({ enum: LimitResetCycle })
  @IsOptional()
  @IsEnum(LimitResetCycle)
  limitResetCycle?: LimitResetCycle;

  @ApiPropertyOptional({ enum: LimitResetBasis })
  @IsOptional()
  @IsEnum(LimitResetBasis)
  limitResetBasis?: LimitResetBasis;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  receiptRequired?: boolean;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  requiredFields?: string[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  duplicateRules?: DuplicateRuleConfig;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  reserveBenefitBalance?: boolean;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  approvalWorkflowId: string;

  @ApiProperty({ enum: SettlementType })
  @IsEnum(SettlementType)
  settlementType: SettlementType;
}
