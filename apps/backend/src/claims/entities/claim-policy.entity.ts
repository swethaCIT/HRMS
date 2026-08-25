import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  ManyToOne,
  JoinColumn,
  Index,
} from 'typeorm';
import { ClaimCategory } from './claim-category.entity';
import { ClaimApprovalWorkflow } from './claim-approval-workflow.entity';
import {
  FinancialTreatment,
  CtcImpact,
  PayrollTreatment,
  SettlementType,
  LimitResetCycle,
  LimitResetBasis,
  DuplicateRuleConfig,
  FrequencyLimitConfig,
} from './claim.enums';

/**
 * "How should this category be handled during this period?" — versioned by
 * (category, effectiveFrom/effectiveTo). Overlap between two active versions
 * of the same category is rejected at the service layer (policy-resolution
 * service does the range check inside a transaction locked on the category
 * row); Postgres range-exclusion constraints would need the btree_gist
 * extension, which isn't enabled anywhere else in this schema, so this is
 * enforced in application code rather than a DB constraint.
 */
@Index('idx_claim_policy_category_effective', [
  'categoryId',
  'effectiveFrom',
  'effectiveTo',
])
@Entity('claim_policies')
export class ClaimPolicy {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index()
  @Column()
  categoryId: string;

  @ManyToOne(() => ClaimCategory)
  @JoinColumn({ name: 'categoryId' })
  category: ClaimCategory;

  @Column({ type: 'int' })
  version: number;

  @Column({ type: 'date' })
  effectiveFrom: Date;

  @Column({ type: 'date', nullable: true })
  effectiveTo: Date | null;

  @Column({ type: 'enum', enum: FinancialTreatment })
  financialTreatment: FinancialTreatment;

  @Column({ type: 'enum', enum: CtcImpact })
  ctcImpact: CtcImpact;

  @Column({ type: 'enum', enum: PayrollTreatment })
  payrollTreatment: PayrollTreatment;

  @Column({ type: 'jsonb', nullable: true })
  eligibilityRules: Record<string, any> | null;

  @Column({ type: 'decimal', precision: 12, scale: 2, nullable: true })
  amountLimit: string | null;

  @Column({ type: 'jsonb', nullable: true })
  frequencyLimit: FrequencyLimitConfig | null;

  @Column({ type: 'enum', enum: LimitResetCycle, nullable: true })
  limitResetCycle: LimitResetCycle | null;

  @Column({ type: 'enum', enum: LimitResetBasis, nullable: true })
  limitResetBasis: LimitResetBasis | null;

  @Column({ default: false })
  receiptRequired: boolean;

  @Column({ type: 'jsonb', default: () => "'[]'" })
  requiredFields: string[];

  @Column({ type: 'jsonb', nullable: true })
  duplicateRules: DuplicateRuleConfig | null;

  @Column({ default: false })
  reserveBenefitBalance: boolean;

  @Index()
  @Column()
  approvalWorkflowId: string;

  @ManyToOne(() => ClaimApprovalWorkflow)
  @JoinColumn({ name: 'approvalWorkflowId' })
  approvalWorkflow: ClaimApprovalWorkflow;

  @Column({ type: 'enum', enum: SettlementType })
  settlementType: SettlementType;

  @Column({ default: true })
  active: boolean;

  @Column()
  createdBy: string;

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;
}
