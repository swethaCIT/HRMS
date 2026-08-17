import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  Index,
} from 'typeorm';

export enum OnboardEmployeeType {
  FRESHER = 'fresher',
  EXPERIENCED = 'experienced',
}

export enum OnboardStatus {
  INVITATION_SENT = 'invitation_sent',
  LINK_OPENED = 'link_opened',
  FORM_IN_PROGRESS = 'form_in_progress',
  SUBMITTED = 'submitted',
  HR_REVIEW = 'hr_review',
  CHANGES_REQUESTED = 'changes_requested',
  APPROVED = 'approved',
  FORWARDED = 'forwarded',
  COMPLETED = 'completed',
}

/**
 * A pre-onboarding candidate record — created by HR before the person has any
 * HRMS account. Deliberately separate from `OnboardingInvite` (see
 * ../../onboarding/entities/onboarding-invite.entity.ts), which is a different,
 * simpler self-registration flow (typed OTP, provisions a User immediately).
 * This one collects a full onboarding form over a long-lived link and never
 * creates a User/Employee itself — see EmployeesService.create().
 */
@Entity('onboarding_records')
export class OnboardingRecord {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  /** Human-friendly reference safe to show in UI/emails — never the secret token. */
  @Index({ unique: true })
  @Column()
  onboardingRef: string;

  /**
   * Full name, kept as a single denormalised column because the field catalog,
   * audit summaries and notification bodies all read it. Always written as
   * `firstName + ' ' + lastName` — never set independently.
   */
  @Column()
  tempName: string;

  @Column({ nullable: true })
  firstName: string;

  @Column({ nullable: true })
  lastName: string;

  @Column()
  mobile: string;

  /** Candidate's personal email — where the secure onboarding link is sent. */
  @Index()
  @Column()
  email: string;

  @Column({ type: 'enum', enum: OnboardEmployeeType })
  employeeType: OnboardEmployeeType;

  @Column({ type: 'date', nullable: true })
  expectedJoiningDate: Date | null;

  @Column({ nullable: true })
  department: string;

  @Column({ nullable: true })
  designation: string;

  // Bare uuid reference to employees.id, not a TypeORM relation — matches the
  // existing Employee.managerId convention (employees/entities/employee.entity.ts),
  // which this codebase never enforces as a real FK either.
  @Column({ nullable: true })
  reportingManagerId: string;

  @Index()
  @Column({
    type: 'enum',
    enum: OnboardStatus,
    default: OnboardStatus.INVITATION_SENT,
  })
  status: OnboardStatus;

  /**
   * Portal credentials. The login id is `onboardingRef` — already unique and
   * safe to display — so only the password is secret. Stored bcrypt-hashed;
   * the plaintext exists once, in the invite email, and is never persisted or
   * returned by any endpoint.
   */
  @Column({ nullable: true, select: false })
  passwordHash: string;

  @Column({ type: 'timestamp', nullable: true })
  credentialsIssuedAt: Date | null;

  /** Cleared on a successful portal sign-in. See portalLockedUntil. */
  @Column({ type: 'int', default: 0 })
  portalFailedAttempts: number;

  /** Set once portalFailedAttempts crosses the threshold; checked before bcrypt. */
  @Column({ type: 'timestamp', nullable: true })
  portalLockedUntil: Date | null;

  @Index()
  @Column()
  createdById: string;

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;
}
