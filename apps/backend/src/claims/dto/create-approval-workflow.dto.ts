import { IsArray, IsNotEmpty, IsOptional, IsString } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import type { ApprovalWorkflowStepConfig } from '../entities/claim.enums';

export class CreateApprovalWorkflowDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  name: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  description?: string;

  @ApiProperty({
    description:
      'Ordered approval steps, e.g. [{order:1,approverType:"REPORTING_MANAGER",reviewStatus:"MANAGER_REVIEW",approvedStatus:"MANAGER_APPROVED"},{order:2,approverType:"FINANCE",role:"finance",reviewStatus:"FINANCE_REVIEW"}]',
  })
  @IsArray()
  steps: ApprovalWorkflowStepConfig[];
}
