import {
  Controller,
  ForbiddenException,
  Headers,
  Post,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiExcludeController } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import { timingSafeEqual } from 'crypto';
import { CalendarReminderService } from '../team-calendar/calendar-reminder.service';
import { NotificationsService } from '../notifications/notifications.service';
import { SkipAudit } from '../audit/skip-audit.decorator';

/**
 * HTTP triggers for the scheduled jobs.
 *
 * The same work also runs on an in-process `@Cron(EVERY_MINUTE)` schedule, which
 * is the right mechanism on a host that keeps the process alive. It is NOT
 * enough on Render's free plan: the service sleeps after ~15 minutes idle and
 * the timers sleep with it, so meeting reminders would simply stop going out.
 *
 * Pointing an external scheduler (cron-job.org, UptimeRobot, GitHub Actions) at
 * `POST /jobs/tick` both wakes the service and runs the work, so reminders keep
 * working on the free plan. Both jobs are idempotent — reminders are deduped per
 * occurrence and the retry only touches rows already marked FAILED — so an extra
 * call is harmless and a missed one is caught by the next.
 *
 * Not in Swagger and not rate-limited: it is infrastructure, not part of the
 * product API.
 */
@ApiExcludeController()
@SkipThrottle()
@Controller('jobs')
export class JobsController {
  constructor(
    private readonly config: ConfigService,
    private readonly reminders: CalendarReminderService,
    private readonly notifications: NotificationsService,
  ) {}

  /**
   * Shared-secret check. Constant-time so the comparison cannot be used to
   * recover the secret a byte at a time, and closed by default: with no
   * CRON_SECRET configured the endpoint is disabled rather than public.
   */
  private authorize(provided?: string): void {
    const expected = this.config.get<string>('CRON_SECRET');
    if (!expected) {
      throw new ServiceUnavailableException(
        'Scheduled-job endpoint is disabled. Set CRON_SECRET to enable it.',
      );
    }
    const a = Buffer.from(provided ?? '');
    const b = Buffer.from(expected);
    if (a.length !== b.length || !timingSafeEqual(a, b)) {
      throw new ForbiddenException('Invalid job secret.');
    }
  }

  /** Runs every scheduled job once. Call this every 1–5 minutes. */
  @Post('tick')
  @SkipAudit()
  async tick(@Headers('x-cron-secret') secret?: string) {
    this.authorize(secret);
    const startedAt = Date.now();

    // Settled, not all: one failing job must not prevent the other from running.
    const [reminders, retries] = await Promise.allSettled([
      this.reminders.sendUpcomingReminders(),
      this.notifications.retryFailedNotifications(),
    ]);

    const describe = (r: PromiseSettledResult<unknown>) =>
      r.status === 'fulfilled'
        ? 'ok'
        : `failed: ${(r.reason as Error)?.message ?? 'unknown'}`;

    return {
      ranAt: new Date().toISOString(),
      durationMs: Date.now() - startedAt,
      calendarReminders: describe(reminders),
      notificationRetries: describe(retries),
    };
  }
}
