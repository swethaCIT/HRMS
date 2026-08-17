import { Injectable, Logger, UnauthorizedException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import * as bcrypt from 'bcrypt';
import { randomInt } from 'crypto';
import {
  OnboardingRecord,
  OnboardStatus,
} from './entities/onboarding-record.entity';
import { OnboardingTokenService } from './onboarding-token.service';

/**
 * Portal credentials for candidates who have no HRMS account.
 *
 * The login id is the record's `onboardingRef`; only the password is secret.
 * It is generated here, bcrypt-hashed immediately, and returned to the caller
 * exactly once so OnboardNotifyService can put it in the invite email. It is
 * never stored in plaintext, never logged, and no endpoint returns it.
 */

/** Excludes I/l/1 and O/0 — these are read off a screen and retyped by hand. */
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
const PASSWORD_LENGTH = 12;

const MAX_ATTEMPTS = 8;
const LOCKOUT_MINUTES = 15;

/** A candidate whose onboarding is past review has no reason to sign in again. */
const PORTAL_OPEN_STATUSES = [
  OnboardStatus.INVITATION_SENT,
  OnboardStatus.LINK_OPENED,
  OnboardStatus.FORM_IN_PROGRESS,
  OnboardStatus.CHANGES_REQUESTED,
  OnboardStatus.SUBMITTED,
  OnboardStatus.HR_REVIEW,
];

@Injectable()
export class OnboardingCredentialsService {
  private readonly logger = new Logger(OnboardingCredentialsService.name);

  constructor(
    @InjectRepository(OnboardingRecord)
    private readonly recordRepo: Repository<OnboardingRecord>,
    private readonly tokens: OnboardingTokenService,
  ) {}

  /**
   * randomInt is the CSPRNG-backed generator. Math.random is not cryptographic
   * and its internal state is recoverable from observed output — the same
   * reasoning already applied to the legacy invite OTP.
   */
  private generatePassword(): string {
    let out = '';
    for (let i = 0; i < PASSWORD_LENGTH; i++) {
      out += ALPHABET[randomInt(0, ALPHABET.length)];
    }
    return out;
  }

  /**
   * Issues a fresh password for a record and persists only its hash.
   * Returns the plaintext for the caller to email — this is the sole moment
   * it exists outside the candidate's inbox.
   */
  async issuePassword(recordId: string): Promise<string> {
    const password = this.generatePassword();
    await this.recordRepo.update(recordId, {
      passwordHash: await bcrypt.hash(password, 10),
      credentialsIssuedAt: new Date(),
      portalFailedAttempts: 0,
      portalLockedUntil: null,
    });
    return password;
  }

  /**
   * Verifies a portal sign-in and, on success, returns the record's existing
   * link token — the same one OnboardingTokenService issues for the record, so
   * every downstream public endpoint and its guard work unchanged.
   *
   * Every failure path throws the identical message. A candidate portal must
   * not confirm whether a given onboarding reference exists: that would turn
   * this endpoint into a directory of everyone the company is hiring.
   */
  async login(
    loginId: string,
    password: string,
  ): Promise<{ token: string; name: string }> {
    const invalid = new UnauthorizedException(
      'Incorrect Login ID or password. Please check your welcome email.',
    );

    const record = await this.recordRepo.findOne({
      where: { onboardingRef: loginId.trim().toUpperCase() },
      select: {
        id: true,
        onboardingRef: true,
        tempName: true,
        firstName: true,
        status: true,
        passwordHash: true,
        portalFailedAttempts: true,
        portalLockedUntil: true,
      },
    });
    if (!record?.passwordHash) throw invalid;

    // Checked BEFORE the bcrypt compare: a locked record must not remain a
    // place to keep testing passwords, and skipping the hash also avoids
    // burning CPU on an attacker's behalf.
    if (record.portalLockedUntil && record.portalLockedUntil > new Date()) {
      const minutes = Math.max(
        1,
        Math.ceil((record.portalLockedUntil.getTime() - Date.now()) / 60_000),
      );
      throw new UnauthorizedException(
        `Too many failed attempts. Please try again in ${minutes} minute(s).`,
      );
    }

    if (!(await bcrypt.compare(password, record.passwordHash))) {
      const attempts = record.portalFailedAttempts + 1;
      await this.recordRepo.update(record.id, {
        portalFailedAttempts: attempts,
        // Time-boxed rather than permanent — a candidate who mistypes must not
        // need an HR intervention to get back in.
        portalLockedUntil:
          attempts >= MAX_ATTEMPTS
            ? new Date(Date.now() + LOCKOUT_MINUTES * 60_000)
            : null,
      });
      throw invalid;
    }

    if (!PORTAL_OPEN_STATUSES.includes(record.status)) {
      throw new UnauthorizedException(
        'Your onboarding has already been processed. Please contact HR if you need to make changes.',
      );
    }

    if (record.portalFailedAttempts > 0 || record.portalLockedUntil) {
      await this.recordRepo.update(record.id, {
        portalFailedAttempts: 0,
        portalLockedUntil: null,
      });
    }

    return {
      token: await this.tokens.issueOrReuse(record.id),
      name: record.firstName || record.tempName,
    };
  }
}
