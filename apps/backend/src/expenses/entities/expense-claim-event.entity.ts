import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  Index,
} from 'typeorm';
import { ExpenseClaimStatus } from './expense-claim.entity';

/** What happened to a claim. */
export enum ExpenseEventAction {
  RAISED = 'raised',
  ATTACHMENT_ADDED = 'attachment_added',
  INFO_REQUESTED = 'info_requested',
  RESUBMITTED = 'resubmitted',
  APPROVED = 'approved',
  REJECTED = 'rejected',
  PAID = 'paid',
  CANCELLED = 'cancelled',
  PAYOUT_DETAILS_VIEWED = 'payout_details_viewed',
}

/**
 * Append-only history for one claim — who did what, when, and what the status
 * moved from and to. Rows are never updated or deleted by the app, matching how
 * `project_activity` keeps a board's history trustworthy.
 *
 * Money movement needs this more than a work item does. When a claimant says
 * they were never paid, or an auditor asks who sanctioned a ₹80,000 trip and on
 * what evidence, the answer has to be a record rather than a current-state
 * guess. PAYOUT_DETAILS_VIEWED is logged here for the same reason: reading
 * someone's bank account is itself an event worth being able to review.
 */
@Entity('expense_claim_events')
export class ExpenseClaimEvent {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index()
  @Column()
  claimId: string;

  @Column({ type: 'enum', enum: ExpenseEventAction })
  action: ExpenseEventAction;

  @Column({ type: 'enum', enum: ExpenseClaimStatus, nullable: true })
  fromStatus: ExpenseClaimStatus | null;

  @Column({ type: 'enum', enum: ExpenseClaimStatus, nullable: true })
  toStatus: ExpenseClaimStatus | null;

  /** users.id of whoever acted — the audit's "who". */
  @Column({ nullable: true })
  actorId: string | null;

  @Column({ nullable: true })
  actorName: string | null;

  @Column({ nullable: true })
  actorRole: string | null;

  /** Free-text note: the rejection reason, the UTR, why info was requested. */
  @Column({ type: 'text', nullable: true })
  note: string | null;

  @CreateDateColumn()
  @Index()
  createdAt: Date;
}
