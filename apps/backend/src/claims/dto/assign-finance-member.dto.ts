import { IsBoolean, IsNotEmpty, IsOptional, IsString } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class AssignFinanceMemberDto {
  @ApiProperty({ description: 'users.id of a user holding the finance role.' })
  @IsString()
  @IsNotEmpty()
  userId: string;

  /**
   * Make them the approver-of-record, demoting the current one. Omitted on an
   * empty roster still makes the first assignee the owner — a project with
   * reviewers but no named owner is a queue nobody is accountable for.
   */
  @ApiPropertyOptional({
    description: 'Make them this project’s approver-of-record.',
  })
  @IsOptional()
  @IsBoolean()
  isPrimary?: boolean;
}
