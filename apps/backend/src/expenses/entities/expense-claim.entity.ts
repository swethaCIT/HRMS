import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  Index,
} from 'typeorm';
import { Exclude } from 'class-transformer';

/**
 * Where a claim is in the reimbursement pipeline.
 *
 *   SUBMITTED      → raised, waiting for the project's finance team
 *   INFO_REQUESTED → sent back for a legible bill / corrected bank detail
 *   APPROVED       → sanctioned, money not yet moved
 *   PAID           → transferred; carries the UTR/reference
 *   REJECTED       → refused, with a reason
 *   CANCELLED      → withdrawn by the claimant before any decision
 *
 * APPROVED and PAID are deliberately separate. Approval is a decision; payout
 * is a bank transfer that happens later and can fail on its own. Merging them
 * would leave no way to express "sanctioned but not yet in my account", which
 * is the exact thing claimants chase finance about.
 */
export enum ExpenseClaimStatus {
  SUBMITTED = 'submitted',
  INFO_REQUESTED = 'info_requested',
  APPROVED = 'approved',
  PAID = 'paid',
  REJECTED = 'rejected',
  CANCELLED = 'cancelled',
}

/** What the money went on. Drives finance reporting more than policy. */
export enum ExpenseCategory {
  TRAVEL = 'travel',
  ACCOMMODATION = 'accommodation',
  MEALS = 'meals',
  CLIENT_ENTERTAINMENT = 'client_entertainment',
  EQUIPMENT = 'equipment',
  TRAINING = 'training',
  INTERNET_PHONE = 'internet_phone',
  RELOCATION = 'relocation',
  OTHER = 'other',
}

/** How the claimant wants the refund to arrive. */
export enum PayoutMethod {
  BANK_TRANSFER = 'bank_transfer',
  UPI = 'upi',
}

/**
 * An out-of-pocket expense an employee wants reimbursed — a client trip, a
 * hotel, equipment bought for the project.
 *
 * A claim is raised AGAINST A PROJECT, and that is what decides who reviews it:
 * the finance members assigned to that project (see ProjectFinanceMember), not
 * a flat "all of finance" queue. That mirrors where the cost actually lands — a
 * project's spend is that project's finance owner's problem.
 *
 * Bank details are SNAPSHOTTED onto the row rather than read from the employee
 * profile at payout time. A claimant can change their account between
 * submitting and being paid, and finance must pay what was reviewed and
 * approved — otherwise the approved artefact and the destination of the money
 * are two different things, which is the gap payment fraud lives in.
 */
@Entity('expense_claims')
export class ExpenseClaim {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  /** Human-facing code shown in mail and on the claim card, e.g. EXP-1007. */
  @Index({ unique: true })
  @Column()
  claimNo: string;

  /* ── Who is claiming ── */

  /** users.id of the claimant — the identity that raised it. */
  @Index()
  @Column()
  raisedById: string;

  /**
   * employees.id of the claimant, resolved once at creation. Denormalised
   * because finance's inbox lists claims by person and would otherwise join
   * through users on every row.
   */
  @Index()
  @Column({ nullable: true })
  employeeId: string | null;

  /** Display name at the time of raising, so history survives a rename. */
  @Column({ nullable: true })
  raisedByName: string | null;

  /* ── What it is for ── */

  /** The project bearing the cost; decides which finance team reviews it. */
  @Index()
  @Column()
  projectId: string;

  @Column({ nullable: true })
  projectName: string | null;

  @Column({
    type: 'enum',
    enum: ExpenseCategory,
    default: ExpenseCategory.OTHER,
  })
  category: ExpenseCategory;

  @Column()
  title: string;

  @Column({ type: 'text', nullable: true })
  description: string | null;

  /**
   * Claimed amount in whole PAISE, not rupees.
   *
   * `decimal` columns come back from the driver as strings and, once coerced,
   * reintroduce binary-float dust into money the moment anything sums them —
   * the same defect the payslip arithmetic was fixed for (it now computes in
   * integer paise throughout). Reimbursement totals are summed constantly (per
   * claim, per project, per month), so this column stores the integer and every
   * rupee figure in the API is derived from it.
   *
   * `bigint` with a transformer: TypeORM returns bigint as a string to preserve
   * values past 2^53, which no expense claim approaches, so the transformer
   * hands back a plain number for arithmetic.
   */
  @Column({
    type: 'bigint',
    transformer: {
      to: (v: number) => v,
      from: (v: string | number | null) => (v === null ? 0 : Number(v)),
    },
  })
  amountPaise: number;

  /** ISO 4217. Per-claim, so a foreign trip is not silently read as INR. */
  @Column({ default: 'INR' })
  currency: string;

  /** When the money was actually spent (not when the claim was filed). */
  @Column({ type: 'date' })
  expenseDate: string;

  /* ── Where the refund should go (snapshot — see the class doc) ── */

  @Column({
    type: 'enum',
    enum: PayoutMethod,
    default: PayoutMethod.BANK_TRANSFER,
  })
  payoutMethod: PayoutMethod;

  @Column({ nullable: true })
  bankAccountHolder: string | null;

  @Column({ nullable: true })
  bankName: string | null;

  /**
   * Full account number. Protected two ways, deliberately.
   *
   * `select: false` means TypeORM does not load the column at all unless a
   * query asks for it by name, so an ordinary find leaves the property
   * undefined — the value is ABSENT rather than present-and-then-stripped. That
   * matters because `@Exclude` alone is only applied by
   * ClassSerializerInterceptor to genuine class instances: the moment any
   * handler returns a spread (`{ ...claim, extra }`), a plain object slips past
   * the interceptor with the number still on it. An e2e test caught exactly
   * that leak, so the column now defends itself instead of relying on every
   * future response shape being an entity.
   *
   * `@Exclude` is kept as the second layer for the paths that DO load it.
   *
   * Finance reads it through the dedicated payout-details endpoint, which is
   * role-checked and audit-logged; everyone else — including the claimant's own
   * list view — sees `bankAccountLast4`.
   */
  @Column({ nullable: true, select: false })
  @Exclude()
  bankAccountNumber: string | null;

  /** Safe to show anywhere: confirms the destination without exposing it. */
  @Column({ nullable: true })
  bankAccountLast4: string | null;

  @Column({ nullable: true })
  bankIfsc: string | null;

  @Column({ nullable: true })
  bankBranch: string | null;

  /** Hidden and excluded for the same reason as the account number: a UPI
   * handle is a payment address, so it is absent unless explicitly selected. */
  @Column({ nullable: true, select: false })
  @Exclude()
  upiId: string | null;

  /* ── Decision ── */

  @Index()
  @Column({
    type: 'enum',
    enum: ExpenseClaimStatus,
    default: ExpenseClaimStatus.SUBMITTED,
  })
  status: ExpenseClaimStatus;

  /** users.id of the finance member who approved/rejected it. */
  @Column({ nullable: true })
  decidedById: string | null;

  @Column({ nullable: true })
  decidedByName: string | null;

  @Column({ type: 'timestamp', nullable: true })
  decidedAt: Date | null;

  @Column({ type: 'text', nullable: true })
  decisionNote: string | null;

  /**
   * What finance actually sanctioned, in paise. Often less than claimed — a
   * per-diem cap, or one disallowed line item — so the payout must never be
   * derived from `amountPaise`. Null until approved.
   */
  @Column({
    type: 'bigint',
    nullable: true,
    transformer: {
      to: (v: number | null) => v,
      from: (v: string | number | null) => (v === null ? null : Number(v)),
    },
  })
  approvedAmountPaise: number | null;

  /* ── Payout ── */

  @Column({ type: 'timestamp', nullable: true })
  paidAt: Date | null;

  @Column({ nullable: true })
  paidById: string | null;

  /** Bank reference / UTR for the transfer — the claimant's proof to chase. */
  @Column({ nullable: true })
  paymentReference: string | null;

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;
}
