import {
  IsEnum,
  IsISO8601,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsPositive,
  IsString,
  Length,
  Matches,
  Max,
  MaxLength,
  ValidateIf,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ExpenseCategory, PayoutMethod } from '../entities/expense-claim.entity';

/**
 * Raising a claim.
 *
 * `amount` is accepted in RUPEES because that is what the claimant reads off
 * the bill, and converted to integer paise on the way in (see
 * ExpensesService.toPaise). Taking paise from the client would move a
 * rounding decision to the caller, and every client would round differently.
 */
export class CreateExpenseClaimDto {
  @ApiProperty({ description: 'Project bearing the cost — decides which finance team reviews it.' })
  @IsString()
  @IsNotEmpty()
  projectId: string;

  @ApiProperty({ enum: ExpenseCategory })
  @IsEnum(ExpenseCategory)
  category: ExpenseCategory;

  @ApiProperty({ example: 'Client visit — Chennai, 3 days' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(160)
  title: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(4000)
  description?: string;

  /**
   * Rupees, up to 2 decimal places. Capped because this is a reimbursement, not
   * a procurement channel: an unbounded amount here is an unbounded payment
   * instruction, and a fat-fingered extra zero should be refused at the edge
   * rather than sanctioned by a tired reviewer.
   */
  @ApiProperty({ example: 12450.5, description: 'Amount in rupees.' })
  @IsNumber({ maxDecimalPlaces: 2 })
  @IsPositive()
  @Max(10_000_000)
  amount: number;

  @ApiPropertyOptional({ default: 'INR' })
  @IsOptional()
  @IsString()
  @Length(3, 3)
  currency?: string;

  @ApiProperty({ example: '2026-08-14', description: 'When the money was spent.' })
  @IsISO8601()
  expenseDate: string;

  /* ── Where the refund should go ── */

  @ApiProperty({ enum: PayoutMethod })
  @IsEnum(PayoutMethod)
  payoutMethod: PayoutMethod;

  // Bank fields are required only for a bank transfer, and the UPI id only for
  // UPI — conditionally, so choosing one method does not force the claimant to
  // invent values for the other.
  @ApiPropertyOptional({ description: 'Required for bank_transfer.' })
  @ValidateIf((o: CreateExpenseClaimDto) => o.payoutMethod === PayoutMethod.BANK_TRANSFER)
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  bankAccountHolder?: string;

  @ApiPropertyOptional({ description: 'Required for bank_transfer.' })
  @ValidateIf((o: CreateExpenseClaimDto) => o.payoutMethod === PayoutMethod.BANK_TRANSFER)
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  bankName?: string;

  @ApiPropertyOptional({ description: 'Required for bank_transfer. 9–18 digits.' })
  @ValidateIf((o: CreateExpenseClaimDto) => o.payoutMethod === PayoutMethod.BANK_TRANSFER)
  @Matches(/^\d{9,18}$/, {
    message: 'bankAccountNumber must be 9 to 18 digits',
  })
  bankAccountNumber?: string;

  @ApiPropertyOptional({ description: 'Required for bank_transfer, e.g. HDFC0001234.' })
  @ValidateIf((o: CreateExpenseClaimDto) => o.payoutMethod === PayoutMethod.BANK_TRANSFER)
  @Matches(/^[A-Z]{4}0[A-Z0-9]{6}$/, {
    message: 'bankIfsc must be a valid IFSC, e.g. HDFC0001234',
  })
  bankIfsc?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(120)
  bankBranch?: string;

  @ApiPropertyOptional({ description: 'Required for upi, e.g. name@bank.' })
  @ValidateIf((o: CreateExpenseClaimDto) => o.payoutMethod === PayoutMethod.UPI)
  @Matches(/^[\w.\-]{2,64}@[a-zA-Z]{2,32}$/, {
    message: 'upiId must look like name@bank',
  })
  upiId?: string;
}
