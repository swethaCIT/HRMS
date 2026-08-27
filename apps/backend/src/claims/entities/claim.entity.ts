import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  Index,
} from 'typeorm';
import {
  ClaimStatus,
  FinancialTreatment,
  CtcImpact,
  PayrollTreatment,
} from './claim.enums';

/**
 * employeeId/categoryId/cancelledBy etc. are plain indexed columns rather
 * than relations, matching the Document/Leave convention elsewhere in this
 * codebase for cross-module references.
 */
@Index('idx_claim_employee_status', ['employeeId', 'status'])
@Index('idx_claim_expense_date', ['expenseDate'])
@Entity('claims')
export class Claim {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index()
  @Column()
  employeeId: string;

  @Index()
  @Column()
  categoryId: string;

  /**
   * The project whose budget bears this cost. A real column, not a key inside
   * `fields`, because it decides WHO APPROVES: PROJECT_FINANCE_TEAM steps route
   * through `project_finance_members` on this value. Routing cannot depend on a
   * free-form jsonb key that a policy's `requiredFields` may or may not ask for.
   *
   * Nullable: benefit and compensation claims (a health top-up, a relocation
   * allowance) belong to a person rather than a project, and forcing one would
   * mean inventing a project for them. Those simply route by role as before.
   */
  @Index()
  @Column({ type: 'varchar', nullable: true })
  projectId: string | null;

  /** Locked at submission; null while still DRAFT (drafts do not lock a policy). */
  @Column({ type: 'varchar', nullable: true })
  policyId: string | null;

  @Column({ type: 'int', nullable: true })
  policyVersion: number | null;

  @Column({ type: 'decimal', precision: 12, scale: 2 })
  claimedAmount: string;

  @Column({ type: 'decimal', precision: 12, scale: 2, nullable: true })
  approvedAmount: string | null;

  @Column({ type: 'decimal', precision: 12, scale: 2, nullable: true })
  rejectedAmount: string | null;

  @Column({ default: 'INR' })
  currency: string;

  @Column({ default: 'INR' })
  baseCurrency: string;

  @Column({ type: 'decimal', precision: 12, scale: 2, nullable: true })
  baseAmount: string | null;

  @Column({ type: 'decimal', precision: 12, scale: 6, default: 1 })
  fxRate: string;

  @Column({ type: 'date', nullable: true })
  fxRateDate: Date | null;

  /** Immutable once submitted — changing it could invalidate the resolved policy/benefit period. */
  @Column({ type: 'date' })
  expenseDate: Date;

  @Column({ type: 'text', nullable: true })
  businessPurpose: string | null;

  @Column({ type: 'text', nullable: true })
  notes: string | null;

  /** Category-specific fields (travelFrom, travelTo, billingMonth, costCenter, project, client, ...), shaped by the policy's requiredFields. */
  @Column({ type: 'jsonb', nullable: true })
  fields: Record<string, any> | null;

  @Column({ type: 'enum', enum: FinancialTreatment, nullable: true })
  financialTreatmentSnapshot: FinancialTreatment | null;

  @Column({ type: 'enum', enum: CtcImpact, nullable: true })
  ctcImpactSnapshot: CtcImpact | null;

  @Column({ type: 'enum', enum: PayrollTreatment, nullable: true })
  payrollTreatmentSnapshot: PayrollTreatment | null;

  /** Full policy config as it existed at submission time — future policy edits must never affect this claim. */
  @Column({ type: 'jsonb', nullable: true })
  policySnapshot: Record<string, any> | null;

  @Column({ type: 'enum', enum: ClaimStatus, default: ClaimStatus.DRAFT })
  status: ClaimStatus;

  /** Which approval-workflow step (1-based) is currently pending; 0 before submission. */
  @Column({ type: 'int', default: 0 })
  currentStepOrder: number;

  /** BenefitBalance row this claim reserved against, when its policy is a reserved COMPENSATION_BENEFIT. Null for BUSINESS_EXPENSE claims. */
  @Column({ type: 'varchar', nullable: true })
  benefitBalanceId: string | null;

  /** Amount currently held in that balance's reservedAmount for this claim — 0 once approved (consumed), rejected, or cancelled (released). */
  @Column({ type: 'decimal', precision: 12, scale: 2, nullable: true })
  reservedAmount: string | null;

  @Column({ type: 'text', nullable: true })
  revisionReason: string | null;

  /** Required whenever approvedAmount < claimedAmount. */
  @Column({ type: 'text', nullable: true })
  adjustmentReason: string | null;

  @Column({ type: 'varchar', nullable: true })
  cancelledBy: string | null;

  @Column({ type: 'text', nullable: true })
  cancelReason: string | null;

  @Column({ type: 'timestamp', nullable: true })
  submittedAt: Date | null;

  @Column({ type: 'timestamp', nullable: true })
  approvedAt: Date | null;

  @Column({ type: 'timestamp', nullable: true })
  settledAt: Date | null;

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;
}
