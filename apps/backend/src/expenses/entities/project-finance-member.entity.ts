import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  Index,
  Unique,
} from 'typeorm';

/**
 * A finance user attached to one project — "the corresponding project finance
 * team" that reviews that project's reimbursement claims.
 *
 * This is a separate table rather than a reuse of `project_team_members`
 * because the two grant unrelated things. A project team member gets board
 * access (work items, sprints, time logging); a finance member gets none of
 * that and instead gets the claimants' bank details. Folding finance into the
 * delivery roster would hand every project team member a route to the money
 * side, or hand finance a route to the board — one table cannot mean both.
 *
 * Assignment is admin-only. Finance staff cannot add themselves to a project,
 * which would otherwise be self-service access to that project's payout data.
 */
@Entity('project_finance_members')
@Unique('UQ_project_finance_member', ['projectId', 'userId'])
export class ProjectFinanceMember {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index()
  @Column()
  projectId: string;

  @Column({ nullable: true })
  projectName: string | null;

  /** users.id of the finance user. Must hold the `finance` role. */
  @Index()
  @Column()
  userId: string;

  /** Denormalised for listing, so the roster screen needs no join. */
  @Column({ nullable: true })
  email: string | null;

  @Column({ nullable: true })
  name: string | null;

  /**
   * The named owner for this project's claims. Everyone assigned can review and
   * pay, but the primary is who the claim is addressed to in mail and who is
   * chased when it sits — a queue with no name on it is a queue nobody owns.
   */
  @Column({ default: false })
  isPrimary: boolean;

  /* ── Audit ── */
  @Column({ nullable: true }) addedById: string | null;
  @Column({ nullable: true }) addedByName: string | null;

  @CreateDateColumn()
  createdAt: Date;
}
