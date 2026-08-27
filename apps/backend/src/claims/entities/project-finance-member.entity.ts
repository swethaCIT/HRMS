import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  Index,
  Unique,
} from 'typeorm';

/**
 * A finance user who owns one project's claims — the "per-project
 * approver-of-record" that ApprovalRoutingService and
 * ClaimApprovalWorkflowsService both note did not exist.
 *
 * Without it, `ApproverType.FINANCE` resolves through
 * `firstNonClaimantWithRole(FINANCE)` — the first active finance user by
 * creation date. With two analysts that is arbitrary: a claim against Atlas is
 * as likely to land on the Insights reviewer as the right one, and no amount of
 * escalation logic can recover the intent because the intent was never
 * recorded. This table records it.
 *
 * A separate table rather than a reuse of `project_team_members` because the
 * two grant unrelated things. A delivery team member gets board access (work
 * items, sprints, time logging); a finance member gets the claim's money side.
 * Folding them together would hand every team member a route to payout data,
 * or hand finance a route to the board — one table cannot mean both.
 *
 * Assignment is admin-only: a finance user able to add themselves to a project
 * could grant themselves that project's claims, which defeats the scoping.
 */
@Entity('project_finance_members')
@Unique('UQ_project_finance_member', ['projectId', 'userId'])
export class ProjectFinanceMember {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index()
  @Column()
  projectId: string;

  @Column({ type: 'varchar', nullable: true })
  projectName: string | null;

  /** users.id of the finance user. Must hold the `finance` role. */
  @Index()
  @Column()
  userId: string;

  /** Denormalised so the roster screen needs no join. */
  @Column({ type: 'varchar', nullable: true })
  email: string | null;

  @Column({ type: 'varchar', nullable: true })
  name: string | null;

  /**
   * The approver-of-record for this project. Everyone assigned can act, but the
   * primary is who routing picks first and who is chased when a claim sits — a
   * queue with no name on it is a queue nobody owns.
   */
  @Column({ default: false })
  isPrimary: boolean;

  /* ── Audit ── */
  @Column({ type: 'varchar', nullable: true }) addedById: string | null;
  @Column({ type: 'varchar', nullable: true }) addedByName: string | null;

  @CreateDateColumn()
  createdAt: Date;
}
