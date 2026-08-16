import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  Index,
} from 'typeorm';

/**
 * One issued refresh token. Stored **hashed**, never in the clear: this table is
 * the thing that lets a session be ended, so a database read must not hand
 * anyone a usable credential.
 *
 * Why this exists: the app issued a single 7-day access token and nothing else.
 * There was no way to end a session — disabling an account left the holder's
 * token working until it expired, because a JWT is valid by signature alone.
 * The JwtStrategy's isActive check narrowed that to its 30s cache TTL, but only
 * while the account row said inactive; a stolen token for a still-active
 * account was good for a full week with no way to revoke it.
 *
 * Rotation: each use issues a new token and marks this one `replacedByTokenId`.
 * If a token that has already been rotated is presented again, that means two
 * parties hold the same token — the legitimate client and a thief — so the
 * whole family is revoked. See AuthService.refresh.
 */
@Entity('refresh_tokens')
export class RefreshToken {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index()
  @Column()
  userId: string;

  /** sha256 of the raw token. Raw values exist only in transit. */
  @Index({ unique: true })
  @Column()
  tokenHash: string;

  /** Groups every token descended from one login, so a reuse can revoke them all. */
  @Index()
  @Column()
  familyId: string;

  @Column({ type: 'timestamp' })
  expiresAt: Date;

  @Column({ type: 'timestamp', nullable: true })
  revokedAt: Date | null;

  /** Why it was revoked — 'rotated' | 'logout' | 'reuse-detected' | 'account-change'. */
  @Column({ type: 'varchar', nullable: true })
  revokedReason: string | null;

  @Column({ type: 'uuid', nullable: true })
  replacedByTokenId: string | null;

  /** Recorded so a user can be shown where their sessions are, and for audit. */
  @Column({ type: 'varchar', nullable: true })
  userAgent: string | null;

  @Column({ type: 'varchar', nullable: true })
  ip: string | null;

  @CreateDateColumn()
  createdAt: Date;
}
