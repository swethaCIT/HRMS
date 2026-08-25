import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  Index,
} from 'typeorm';

/**
 * Purely a UI grouping hint for the "pick a category" screen — NOT
 * authoritative. Real behaviour (financial treatment, limits, approval
 * routing, settlement) always comes from the category's resolved
 * ClaimPolicy for the expense date, never from this field. See
 * policy-resolution.service.ts.
 */
export enum CategoryGroup {
  BUSINESS_EXPENSE = 'business_expense',
  COMPENSATION_BENEFIT = 'compensation_benefit',
}

@Entity('claim_categories')
export class ClaimCategory {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index({ unique: true })
  @Column()
  code: string;

  @Column()
  name: string;

  @Column({ type: 'text', nullable: true })
  description: string;

  @Column({ type: 'enum', enum: CategoryGroup })
  group: CategoryGroup;

  @Column({ default: true })
  active: boolean;

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;
}
