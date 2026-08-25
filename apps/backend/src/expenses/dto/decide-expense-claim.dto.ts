import {
  IsBoolean,
  IsEnum,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsPositive,
  IsString,
  Max,
  MaxLength,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ExpenseAttachmentKind } from '../entities/expense-attachment.entity';

/**
 * Approving a claim. `approvedAmount` is optional — omitted means "sanction the
 * full claim", which is the common case; supplying a smaller figure records a
 * part-approval (a per-diem cap, one disallowed line item). It is never allowed
 * to exceed the claim, since finance approving MORE than was asked for is
 * always an error rather than generosity.
 */
export class ApproveExpenseClaimDto {
  @ApiPropertyOptional({
    description: 'Rupees actually sanctioned. Omit to approve the full claim.',
  })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @IsPositive()
  @Max(10_000_000)
  approvedAmount?: number;

  @ApiPropertyOptional({ description: 'Shown to the claimant — required if you cut the amount.' })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  note?: string;
}

/**
 * Rejecting a claim. The note is REQUIRED: a refusal with no reason is the one
 * outcome the claimant can neither act on nor appeal, and it is what makes
 * people re-file the same claim unchanged.
 */
export class RejectExpenseClaimDto {
  @ApiProperty({ description: 'Why it was refused. Shown to the claimant.' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(2000)
  note: string;
}

/** Sending a claim back for better evidence — also requires saying what is missing. */
export class RequestInfoDto {
  @ApiProperty({ description: 'What the claimant needs to fix or attach.' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(2000)
  note: string;
}

/**
 * Recording that the money was actually transferred.
 *
 * `paymentReference` is required — the UTR is the claimant's only independent
 * proof, and "marked paid with no reference" is indistinguishable from a
 * mis-click on the day someone asks where their money is.
 */
export class MarkPaidDto {
  @ApiProperty({ description: 'Bank reference / UTR for the transfer.' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  paymentReference: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  note?: string;
}

/** Cancelling a claim you raised. */
export class CancelExpenseClaimDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  note?: string;
}

/**
 * Assigning a finance user to a project. Admin-only at the controller — see
 * ProjectFinanceMember for why finance cannot self-assign.
 */
export class AddFinanceMemberDto {
  @ApiProperty({ description: 'users.id of a user holding the finance role.' })
  @IsString()
  @IsNotEmpty()
  userId: string;

  @ApiPropertyOptional({
    description: 'Make them the named owner for this project (demotes the current one).',
  })
  @IsOptional()
  @IsBoolean()
  isPrimary?: boolean;
}

/** The `kind` of an uploaded file, sent alongside the multipart body. */
export class UploadAttachmentDto {
  @ApiProperty({ enum: ExpenseAttachmentKind })
  @IsEnum(ExpenseAttachmentKind)
  kind: ExpenseAttachmentKind;
}
