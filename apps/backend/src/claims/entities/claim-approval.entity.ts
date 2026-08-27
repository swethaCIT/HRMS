import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  Index,
} from 'typeorm';
import { ApproverType, ApprovalAction } from './claim.enums';

/**
 * One row per approval step per claim, created (action=null) the moment the
 * step becomes active and updated with the decision. The ordered set of rows
 * for a claimId is its approval timeline.
 */
@Entity('claim_approvals')
export class ClaimApproval {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index()
  @Column()
  claimId: string;

  @Column({ type: 'int' })
  workflowStep: number;

  @Column({ type: 'enum', enum: ApproverType })
  approverType: ApproverType;

  /** The user who actually decided (or is assigned to decide) this step. */
  @Column({ type: 'varchar', nullable: true })
  approverId: string | null;

  @Column({ type: 'enum', enum: ApprovalAction, nullable: true })
  action: ApprovalAction | null;

  @Column({ type: 'text', nullable: true })
  comments: string | null;

  /** Set on a PARTIALLY_APPROVED decision; the amount this step approved. */
  @Column({ type: 'decimal', precision: 12, scale: 2, nullable: true })
  approvedAmount: string | null;

  /** True when no eligible non-claimant approver existed and Admin was assigned this step directly. */
  @Column({ default: false })
  isAdminEscalation: boolean;

  @Column({ type: 'timestamp', nullable: true })
  actionAt: Date | null;

  @CreateDateColumn()
  createdAt: Date;
}
