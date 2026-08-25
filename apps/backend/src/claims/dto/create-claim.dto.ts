import {
  IsBoolean,
  IsDateString,
  IsNotEmpty,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  Min,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class CreateClaimDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  categoryId: string;

  /**
   * Optional because not every claim belongs to a project — a health top-up or
   * a relocation allowance belongs to a person. When it IS set, it decides who
   * approves: PROJECT_FINANCE_TEAM steps route through the project's finance
   * roster instead of the flat finance role pool.
   */
  @ApiPropertyOptional({
    description:
      'Project whose budget bears the cost. Set it for project expenses so the claim reaches that project’s finance owner.',
  })
  @IsOptional()
  @IsString()
  projectId?: string;

  @ApiProperty()
  @IsNumber()
  @Min(0.01)
  claimedAmount: number;

  @ApiPropertyOptional({ default: 'INR' })
  @IsOptional()
  @IsString()
  currency?: string;

  @ApiProperty()
  @IsDateString()
  expenseDate: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  businessPurpose?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  notes?: string;

  @ApiPropertyOptional({
    description:
      "Category-specific fields, shaped by the resolved policy's requiredFields (e.g. travelFrom, travelTo, billingMonth, costCenter).",
  })
  @IsOptional()
  @IsObject()
  fields?: Record<string, any>;

  @ApiPropertyOptional({
    description: 'Submit immediately instead of saving as a draft.',
    default: false,
  })
  @IsOptional()
  @IsBoolean()
  submit?: boolean;
}
