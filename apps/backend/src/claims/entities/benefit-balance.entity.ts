import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  Index,
} from 'typeorm';

/**
 * Persistent, period-scoped balance for a COMPENSATION_BENEFIT category.
 * Available = limitAmount - consumedAmount - reservedAmount, always read off
 * this row — never recomputed by scanning historical claims. Mutations must
 * go through BenefitBalanceService, which locks the row (`pessimistic_write`
 * inside a DataSource transaction) before reading/writing it; this is the
 * first use of that pattern in the codebase (nothing here previously needed
 * atomic read-modify-write), see benefit-balance.service.ts.
 */
@Index(
  'idx_benefit_balance_employee_category_period',
  ['employeeId', 'categoryId', 'periodStart', 'periodEnd'],
  { unique: true },
)
@Entity('benefit_balances')
export class BenefitBalance {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index()
  @Column()
  employeeId: string;

  @Index()
  @Column()
  categoryId: string;

  @Column()
  policyId: string;

  @Column({ type: 'int' })
  policyVersion: number;

  @Column({ type: 'date' })
  periodStart: Date;

  @Column({ type: 'date' })
  periodEnd: Date;

  @Column({ type: 'decimal', precision: 12, scale: 2 })
  limitAmount: string;

  @Column({ type: 'decimal', precision: 12, scale: 2, default: 0 })
  consumedAmount: string;

  @Column({ type: 'decimal', precision: 12, scale: 2, default: 0 })
  reservedAmount: string;

  @Column({ default: 'INR' })
  currency: string;

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;
}
