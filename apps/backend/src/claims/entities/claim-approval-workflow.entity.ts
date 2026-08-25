import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
} from 'typeorm';
import { ApprovalWorkflowStepConfig } from './claim.enums';

/**
 * A reusable, named approval route (e.g. "Manager -> Finance",
 * "Manager -> HR"), referenced by one or more ClaimPolicy rows. Nothing like
 * this exists elsewhere in the codebase — every other module's approval is a
 * single hard-coded role check — so this is new, minimal infrastructure
 * rather than a duplicate of something reusable.
 */
@Entity('claim_approval_workflows')
export class ClaimApprovalWorkflow {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column()
  name: string;

  @Column({ type: 'text', nullable: true })
  description: string;

  @Column({ type: 'jsonb' })
  steps: ApprovalWorkflowStepConfig[];

  @Column({ default: true })
  active: boolean;

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;
}
