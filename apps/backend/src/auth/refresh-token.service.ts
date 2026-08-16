import { Injectable, Logger, UnauthorizedException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { IsNull, LessThan, Repository } from 'typeorm';
import { ConfigService } from '@nestjs/config';
import { createHash, randomBytes, randomUUID } from 'crypto';
import { RefreshToken } from './entities/refresh-token.entity';

export interface IssueContext {
  ip?: string;
  userAgent?: string;
}

/**
 * Issues, rotates and revokes refresh tokens.
 *
 * Tokens are opaque random strings, not JWTs — there is nothing to read out of
 * them and they are only meaningful against this table, so revocation is a
 * simple row update rather than a signature problem.
 */
@Injectable()
export class RefreshTokenService {
  private readonly logger = new Logger(RefreshTokenService.name);

  constructor(
    @InjectRepository(RefreshToken)
    private readonly repo: Repository<RefreshToken>,
    private readonly config: ConfigService,
  ) {}

  /** Days a refresh token stays valid. The access token is minutes; this is the real session length. */
  private ttlDays(): number {
    const raw = Number(this.config.get('REFRESH_TOKEN_EXPIRES_DAYS'));
    return Number.isFinite(raw) && raw > 0 ? raw : 30;
  }

  /**
   * sha256, not bcrypt. These are 256 bits of CSPRNG output, not user-chosen
   * passwords — there is no dictionary to attack, so a slow KDF buys nothing
   * and would be paid on every refresh. Hashing at all is what matters: a
   * database leak must not yield usable sessions.
   */
  private hash(raw: string): string {
    return createHash('sha256').update(raw).digest('hex');
  }

  /** Mint a new token, optionally continuing an existing family (a rotation). */
  async issue(
    userId: string,
    ctx?: IssueContext,
    familyId?: string,
  ): Promise<{ token: string; row: RefreshToken }> {
    const raw = randomBytes(48).toString('base64url');
    const row = await this.repo.save(
      this.repo.create({
        userId,
        tokenHash: this.hash(raw),
        familyId: familyId ?? randomUUID(),
        expiresAt: new Date(Date.now() + this.ttlDays() * 86_400_000),
        revokedAt: null,
        revokedReason: null,
        replacedByTokenId: null,
        userAgent: ctx?.userAgent?.slice(0, 255) ?? null,
        ip: ctx?.ip ?? null,
      }),
    );
    return { token: raw, row };
  }

  /**
   * Exchange a refresh token for a fresh one. Returns the owning userId.
   *
   * Presenting an already-rotated token means the same secret is held twice —
   * the real client and someone who copied it. There is no way to tell which is
   * which, so the safe move is to end the whole family and make both parties
   * sign in again.
   */
  async rotate(
    raw: string,
    ctx?: IssueContext,
  ): Promise<{ userId: string; token: string }> {
    const row = await this.repo.findOne({
      where: { tokenHash: this.hash(raw) },
    });
    if (!row) throw new UnauthorizedException('Invalid refresh token.');

    if (row.revokedAt) {
      await this.revokeFamily(row.familyId, 'reuse-detected');
      this.logger.warn(
        `Refresh token reuse detected for user ${row.userId} (family ${row.familyId}) — all sessions in that family revoked.`,
      );
      throw new UnauthorizedException(
        'This session has been ended. Please sign in again.',
      );
    }

    if (row.expiresAt.getTime() <= Date.now()) {
      throw new UnauthorizedException(
        'Your session has expired. Please sign in again.',
      );
    }

    const next = await this.issue(row.userId, ctx, row.familyId);
    await this.repo.update(row.id, {
      revokedAt: new Date(),
      revokedReason: 'rotated',
      replacedByTokenId: next.row.id,
    });
    return { userId: row.userId, token: next.token };
  }

  /** End one session (sign-out). Unknown tokens are ignored — sign-out must not fail. */
  async revoke(raw: string, reason = 'logout'): Promise<void> {
    await this.repo.update(
      { tokenHash: this.hash(raw), revokedAt: IsNull() },
      { revokedAt: new Date(), revokedReason: reason },
    );
  }

  async revokeFamily(familyId: string, reason: string): Promise<void> {
    await this.repo.update(
      { familyId, revokedAt: IsNull() },
      { revokedAt: new Date(), revokedReason: reason },
    );
  }

  /**
   * End every session a user has. Called when an account is disabled, its role
   * changes, or its password is reset — the three cases where a token issued
   * under the old state must stop working immediately.
   */
  async revokeAllForUser(userId: string, reason: string): Promise<number> {
    const res = await this.repo.update(
      { userId, revokedAt: IsNull() },
      { revokedAt: new Date(), revokedReason: reason },
    );
    return res.affected ?? 0;
  }

  /** Housekeeping: drop rows that are long past use. Driven by the jobs endpoint. */
  async pruneExpired(olderThanDays = 7): Promise<number> {
    const cutoff = new Date(Date.now() - olderThanDays * 86_400_000);
    const res = await this.repo.delete({ expiresAt: LessThan(cutoff) });
    return res.affected ?? 0;
  }
}
