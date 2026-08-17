import {
  Injectable,
  UnauthorizedException,
  BadRequestException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import * as bcrypt from 'bcrypt';
import { randomInt } from 'crypto';
import { UsersService } from '../users/users.service';
import { MailService } from '../mail/mail.service';
import { LoginDto } from './dto/login.dto';
import { CreateUserDto } from '../users/dto/create-user.dto';
import { UserRole } from '../users/entities/user.entity';
import { AuditService } from '../audit/audit.service';
import { AuditAction } from '../audit/entities/audit-log.entity';
import { RefreshTokenService, IssueContext } from './refresh-token.service';

@Injectable()
export class AuthService {
  constructor(
    private readonly usersService: UsersService,
    private readonly jwtService: JwtService,
    private readonly mail: MailService,
    private readonly config: ConfigService,
    private readonly audit: AuditService,
    private readonly refreshTokens: RefreshTokenService,
  ) {}

  /**
   * Public self-registration. The role is FORCED to `employee` and never taken
   * from the request body: this endpoint is unauthenticated, so honouring a
   * caller-supplied role would let anyone mint themselves an admin account.
   * Privileged accounts are created only via the admin-guarded `POST /users`.
   */
  async register(dto: CreateUserDto, ctx?: IssueContext) {
    const user = await this.usersService.create({
      ...dto,
      role: UserRole.EMPLOYEE,
    });
    return this.signToken(user.id, user.email, ctx);
  }

  /**
   * `ctx` carries request metadata for the audit trail. Failed attempts are
   * recorded too — a burst of them against one account is the signal you
   * actually want, and it never reaches any other logging path.
   */
  async login(dto: LoginDto, ctx?: { ip?: string; userAgent?: string }) {
    const fail = (reason: string) => {
      void this.audit.record({
        action: AuditAction.LOGIN_FAILED,
        entityType: 'auth',
        entityLabel: dto.email,
        actor: { name: dto.email },
        summary: `Failed sign-in for ${dto.email} — ${reason}`,
        ip: ctx?.ip,
        userAgent: ctx?.userAgent,
        success: false,
      });
    };

    const user = await this.usersService.findByEmail(dto.email);
    if (!user) {
      fail('no such account');
      throw new UnauthorizedException('Invalid credentials');
    }
    if (!user.isActive) {
      fail('account disabled');
      throw new UnauthorizedException('Account is disabled');
    }

    // Checked BEFORE the bcrypt compare: a locked account must not be a place
    // to keep testing passwords, and skipping the hash also avoids burning CPU
    // on attempts that cannot succeed.
    if (user.lockedUntil && user.lockedUntil.getTime() > Date.now()) {
      const mins = Math.max(
        1,
        Math.ceil((user.lockedUntil.getTime() - Date.now()) / 60_000),
      );
      fail('account temporarily locked');
      throw new UnauthorizedException(
        `Too many failed sign-in attempts. Try again in ${mins} minute(s).`,
      );
    }

    const valid = await bcrypt.compare(dto.password, user.password);
    if (!valid) {
      const attempts = await this.usersService.registerFailedLogin(
        user.id,
        AuthService.MAX_LOGIN_ATTEMPTS,
        AuthService.LOCKOUT_MINUTES,
      );
      if (attempts >= AuthService.MAX_LOGIN_ATTEMPTS) {
        // Every session is ended too: if this was a real compromise attempt,
        // any token already issued should stop working as well.
        await this.refreshTokens.revokeAllForUser(user.id, 'account-locked');
        fail(`wrong password — account locked after ${attempts} attempts`);
        throw new UnauthorizedException(
          `Too many failed sign-in attempts. Try again in ${AuthService.LOCKOUT_MINUTES} minutes.`,
        );
      }
      fail('wrong password');
      throw new UnauthorizedException('Invalid credentials');
    }

    // Successful sign-in clears the counter.
    if (user.failedLoginAttempts || user.lockedUntil) {
      await this.usersService.clearFailedLogins(user.id);
    }

    void this.audit.record({
      action: AuditAction.LOGIN,
      entityType: 'auth',
      entityId: user.id,
      entityLabel: user.email,
      actor: { id: user.id, name: user.email.split('@')[0], role: user.role },
      summary: `${user.email} signed in`,
      ip: ctx?.ip,
      userAgent: ctx?.userAgent,
    });

    return this.signToken(user.id, user.email, ctx);
  }

  /* ── Forgot / reset password ── */

  /** Wrong-code attempts allowed before the reset token is burned. */
  private static readonly MAX_OTP_ATTEMPTS = 5;

  /**
   * Consecutive wrong passwords before the account is locked, and for how long.
   *
   * The reset-OTP path already burned its token after 5 wrong guesses, but the
   * password itself had no equivalent — the only brake was the per-IP throttle,
   * which an attacker spreads across addresses. The lock is time-boxed rather
   * than permanent so a genuine user who mistypes is inconvenienced for minutes,
   * not locked out until an admin intervenes.
   */
  private static readonly MAX_LOGIN_ATTEMPTS = 8;
  private static readonly LOCKOUT_MINUTES = 15;

  private genOtp(): string {
    // crypto.randomInt, not Math.random: V8's PRNG is not cryptographic and its
    // internal state can be recovered from observed outputs, so an attacker who
    // can trigger and read their own OTPs could predict someone else's.
    return String(randomInt(100000, 1000000));
  }

  async forgotPassword(email: string) {
    const user = await this.usersService.findByEmail(email);
    // Returning the OTP in the HTTP response is an account-takeover primitive,
    // so it requires an explicit opt-in rather than merely "NODE_ENV isn't
    // production" — a plain `node dist/main` with no env set would otherwise
    // expose it. Set EXPOSE_DEV_OTP=true locally when there's no mail provider.
    const isDev =
      this.config.get('NODE_ENV') !== 'production' &&
      this.config.get('EXPOSE_DEV_OTP') === 'true';
    // Always return success (don't reveal whether the email exists).
    if (!user) return { sent: true };

    const otp = this.genOtp();
    const hash = await bcrypt.hash(otp, 10);
    const expires = new Date(Date.now() + 15 * 60 * 1000); // 15 min
    await this.usersService.setResetToken(user.id, hash, expires);
    await this.mail.send(
      email,
      'Your HRMS password reset code',
      `Your password reset code is ${otp}. It expires in 15 minutes. If you didn't request this, ignore this email.`,
    );
    // In dev (no mail provider), surface the OTP so the flow is testable.
    return isDev ? { sent: true, devOtp: otp } : { sent: true };
  }

  async resetPassword(email: string, otp: string, newPassword: string) {
    const user = await this.usersService.findByEmail(email);
    if (!user || !user.resetTokenHash || !user.resetTokenExpires) {
      throw new BadRequestException('Invalid or expired reset code');
    }
    if (new Date(user.resetTokenExpires).getTime() < Date.now()) {
      throw new BadRequestException('Reset code has expired');
    }

    const valid = await bcrypt.compare(otp, user.resetTokenHash);
    if (!valid) {
      // Without a counter the 6-digit code stayed guessable for the full 15
      // minutes, and the global 300 req/min throttle is per-IP — trivially
      // sidestepped. Burn the token after a handful of wrong guesses.
      const attempts = (user.resetAttempts ?? 0) + 1;
      if (attempts >= AuthService.MAX_OTP_ATTEMPTS) {
        await this.usersService.clearResetToken(user.id);
        throw new BadRequestException(
          'Too many incorrect codes. Request a new reset code.',
        );
      }
      await this.usersService.setResetAttempts(user.id, attempts);
      throw new BadRequestException(
        `Invalid reset code. ${AuthService.MAX_OTP_ATTEMPTS - attempts} attempt(s) remaining.`,
      );
    }

    await this.usersService.setPassword(user.id, newPassword);
    // Whoever prompted the reset may not be the account owner. End every
    // session issued before it, so a thief holding a refresh token is out.
    await this.refreshTokens.revokeAllForUser(user.id, 'password-reset');
    // One-time use: clear the token so the same code can't be replayed.
    await this.usersService.clearResetToken(user.id);
    return { success: true };
  }

  /**
   * Issue a short-lived access token plus a long-lived refresh token.
   *
   * The access token used to last 7 days on its own, which made a leaked token
   * unrevokable for a week — a JWT is valid by signature, so there was nothing
   * to take away. It is now minutes, and the session lives in `refresh_tokens`
   * where it can actually be ended.
   */
  private async signToken(userId: string, email: string, ctx?: IssueContext) {
    const payload = { sub: userId, email };
    const { token: refresh_token } = await this.refreshTokens.issue(
      userId,
      ctx,
    );
    return {
      access_token: this.jwtService.sign(payload),
      refresh_token,
      token_type: 'Bearer',
      expires_in: this.accessTokenSeconds(),
      user: { id: userId, email },
    };
  }

  /** Access-token lifetime in seconds, so a client knows when to refresh. */
  private accessTokenSeconds(): number {
    const raw = String(this.config.get('JWT_EXPIRES_IN', '15m')).trim();
    const m = /^(\d+)([smhd])$/.exec(raw);
    if (!m) return 900;
    const n = Number(m[1]);
    return (
      n * ({ s: 1, m: 60, h: 3600, d: 86400 } as Record<string, number>)[m[2]]
    );
  }

  /** Exchange a refresh token for a new pair. Rotates, so the old one dies. */
  async refresh(rawToken: string, ctx?: IssueContext) {
    const { userId, token: refresh_token } = await this.refreshTokens.rotate(
      rawToken,
      ctx,
    );
    const user = await this.usersService.findOne(userId);
    // The account may have been disabled since the token was issued — a
    // refresh is exactly the moment to notice.
    if (!user || !user.isActive) {
      await this.refreshTokens.revokeAllForUser(userId, 'account-change');
      throw new UnauthorizedException('This account is no longer active.');
    }
    return {
      access_token: this.jwtService.sign({ sub: user.id, email: user.email }),
      refresh_token,
      token_type: 'Bearer',
      expires_in: this.accessTokenSeconds(),
      user: { id: user.id, email: user.email },
    };
  }

  /** End this one session. */
  async logout(rawToken?: string) {
    if (rawToken) await this.refreshTokens.revoke(rawToken, 'logout');
    return { ok: true };
  }
}
