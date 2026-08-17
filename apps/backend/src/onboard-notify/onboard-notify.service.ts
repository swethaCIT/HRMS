import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { ConfigService } from '@nestjs/config';
import { randomBytes } from 'crypto';
import {
  OnboardingRecord,
  OnboardEmployeeType,
  OnboardStatus,
} from './entities/onboarding-record.entity';
import { OnboardingFormResponse } from './entities/onboarding-form-response.entity';
import {
  OnboardingReview,
  OnboardReviewDecision,
} from './entities/onboarding-review.entity';
import {
  OnboardingForward,
  OnboardForwardStatus,
} from './entities/onboarding-forward.entity';
import { CreateOnboardingRecordDto } from './dto/create-onboarding-record.dto';
import { ReviewDecisionDto } from './dto/review-decision.dto';
import { ForwardDecisionDto } from './dto/forward-decision.dto';
import { OnboardingTokenService } from './onboarding-token.service';
import { OnboardingCredentialsService } from './onboarding-credentials.service';
import {
  ONBOARD_FIELD_CATALOG,
  DEFAULT_DEPARTMENT_FIELDS,
  renderFieldsForNotification,
} from './onboarding-field-catalog';
import { clampPaging } from '../common/utils/pagination';
import { NotificationsService } from '../notifications/notifications.service';
import { NotificationTemplatesService } from '../notifications/notification-templates.service';
import {
  NotificationType,
  NotificationStatus,
} from '../notifications/entities/notification.entity';
import { MailService } from '../mail/mail.service';
import { UsersService } from '../users/users.service';
import { EmployeesService } from '../employees/employees.service';
import { AuditService, AuditActor } from '../audit/audit.service';
import { AuditAction } from '../audit/entities/audit-log.entity';

const REVIEWABLE_STATUSES = [OnboardStatus.SUBMITTED, OnboardStatus.HR_REVIEW];
const RESENDABLE_STATUSES = [
  OnboardStatus.INVITATION_SENT,
  OnboardStatus.LINK_OPENED,
];

/**
 * Outcome of an outbound candidate email. Notifying is deliberately NOT allowed
 * to fail the operation that triggered it: the record (or the status change)
 * is already committed by the time we get here, so throwing would tell HR the
 * action failed while the database says it succeeded — and HR would retry,
 * creating duplicates that no endpoint can delete.
 */
interface MailOutcome {
  delivered: boolean;
  error?: string;
}

@Injectable()
export class OnboardNotifyService {
  private readonly logger = new Logger(OnboardNotifyService.name);

  constructor(
    @InjectRepository(OnboardingRecord)
    private readonly recordRepo: Repository<OnboardingRecord>,
    @InjectRepository(OnboardingFormResponse)
    private readonly responseRepo: Repository<OnboardingFormResponse>,
    @InjectRepository(OnboardingReview)
    private readonly reviewRepo: Repository<OnboardingReview>,
    @InjectRepository(OnboardingForward)
    private readonly forwardRepo: Repository<OnboardingForward>,
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly tokens: OnboardingTokenService,
    private readonly templates: NotificationTemplatesService,
    private readonly notifications: NotificationsService,
    private readonly mail: MailService,
    private readonly users: UsersService,
    private readonly employees: EmployeesService,
    private readonly audit: AuditService,
    private readonly config: ConfigService,
    private readonly credentials: OnboardingCredentialsService,
  ) {}

  private companyName(): string {
    return this.config.get<string>('COMPANY_NAME') || 'HRMS';
  }

  /**
   * The "about the company" paragraph in the welcome email. Configurable so
   * it can be changed without a migration; the fallback is deliberately
   * generic rather than empty, so the email never ships with a blank section.
   */
  private companyAbout(): string {
    return (
      this.config.get<string>('COMPANY_ABOUT') ||
      `${this.companyName()} is a people-first organisation built around solving hard problems together. ` +
        `Our teams work across engineering, delivery and operations, and we invest heavily in helping people ` +
        `grow into the work they want to be doing. You are joining a group that cares about doing things properly.`
    );
  }

  private tokenExpiryDays(): number {
    const days = Number(this.config.get('ONBOARDING_TOKEN_EXPIRY_DAYS'));
    return Number.isFinite(days) && days > 0 ? days : 7;
  }

  private baseUrl(): string {
    return (
      this.config.get<string>('PUBLIC_BASE_URL') ||
      `http://localhost:${this.config.get('PORT') || 3000}`
    ).replace(/\/+$/, '');
  }

  /**
   * The candidate-facing portal URL. Unlike the old per-token link this is the
   * same address for everyone — possession of the URL grants nothing, because
   * the login id and password are what open it. The token is issued server-side
   * after a successful sign-in.
   */
  private portalLink(): string {
    return `${this.baseUrl()}/api/v1/onboard-notify/portal`;
  }

  /** Legacy per-token deep link, still served for tokens already in the wild. */
  private publicLink(token: string): string {
    return `${this.baseUrl()}/api/v1/onboard-notify/public/${token}`;
  }

  private async inviteTemplateKey(type: OnboardEmployeeType): Promise<string> {
    return type === OnboardEmployeeType.FRESHER
      ? 'onboarding.invite.fresher'
      : 'onboarding.invite.experienced';
  }

  /**
   * Issues a fresh portal password and mails it with the company blurb and the
   * portal link. A new password is minted on every send — including a resend —
   * because only the hash is kept, so the previous plaintext is unrecoverable
   * by design. A resend therefore invalidates the earlier password, which is
   * also the behaviour you want if the first email went astray.
   */
  private async sendInviteEmail(
    record: OnboardingRecord,
  ): Promise<MailOutcome> {
    try {
      const password = await this.credentials.issuePassword(record.id);
      const key = await this.inviteTemplateKey(record.employeeType);
      const { subject, body } = await this.templates.render(key, {
        company: this.companyName(),
        about: this.companyAbout(),
        name: record.firstName || record.tempName,
        link: this.portalLink(),
        loginId: record.onboardingRef,
        password,
        expiryDays: String(this.tokenExpiryDays()),
      });
      const { delivered } = await this.mail.send(record.email, subject, body);
      return { delivered };
    } catch (err: any) {
      // Most likely the template row is missing — NotificationTemplatesService
      // throws rather than returning null. Swallow it here on purpose; see
      // MailOutcome. The record survives and HR can hit Resend.
      this.logger.error(
        `Onboarding invite for ${record.onboardingRef} could not be sent: ${err?.message}`,
      );
      return { delivered: false, error: err?.message ?? 'unknown error' };
    }
  }

  /** `OBN-<yyyymmdd>-<6 hex>`. Safe to show in UI and email — never the token. */
  private newRef(): string {
    return `OBN-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${randomBytes(3).toString('hex').toUpperCase()}`;
  }

  async create(dto: CreateOnboardingRecordDto, actor: AuditActor) {
    const firstName = dto.firstName.trim();
    const lastName = dto.lastName.trim();

    const base = {
      firstName,
      lastName,
      // Denormalised full name — the field catalog, audit summaries and
      // notification bodies all read tempName, so it is always kept in sync
      // here rather than recomposed at each of those call sites.
      tempName: `${firstName} ${lastName}`,
      mobile: dto.mobile,
      email: dto.email,
      employeeType: dto.employeeType,
      expectedJoiningDate: dto.expectedJoiningDate
        ? new Date(dto.expectedJoiningDate)
        : null,
      department: dto.department,
      designation: dto.designation,
      reportingManagerId: dto.reportingManagerId,
      status: OnboardStatus.INVITATION_SENT,
      createdById: actor.id!,
    };

    // `onboardingRef` is only 3 random bytes and carries a UNIQUE index, so a
    // same-day collision is possible. Without this retry it surfaces as a raw
    // 500. Same pattern as WorkItemsService.saveWithSeqRetry.
    let record: OnboardingRecord | undefined;
    for (let attempt = 0; attempt < 5; attempt++) {
      try {
        record = await this.recordRepo.save(
          this.recordRepo.create({ ...base, onboardingRef: this.newRef() }),
        );
        break;
      } catch (err: any) {
        const isDuplicateRef =
          err?.code === '23505' &&
          String(err?.detail ?? err?.message).includes('onboardingRef');
        if (!isDuplicateRef || attempt === 4) throw err;
      }
    }

    const invite = await this.sendInviteEmail(record!);

    void this.audit.record({
      action: AuditAction.CREATED,
      entityType: 'onboarding_record',
      entityId: record!.id,
      entityLabel: record!.onboardingRef,
      actor,
      subjectName: record!.tempName,
      summary:
        `${actor.name ?? 'HR'} started ${record!.employeeType} onboarding for ${record!.tempName} (${record!.onboardingRef})` +
        (invite.error ? ` — invite email FAILED: ${invite.error}` : ''),
    });

    // `inviteDelivered` lets the caller tell the candidate was reached from the
    // record merely existing. It is false in dev too, where MailService only
    // logs; `inviteError` is what distinguishes "not configured" from "broken".
    return {
      ...record!,
      inviteDelivered: invite.delivered,
      inviteError: invite.error,
    };
  }

  async findAll(status?: OnboardStatus, limit?: number, offset?: number) {
    const { take, skip } = clampPaging(limit, offset);
    const where = status ? { status } : {};
    const [items, total] = await this.recordRepo.findAndCount({
      where,
      order: { createdAt: 'DESC' },
      take,
      skip,
    });
    return { items, total, limit: take, offset: skip };
  }

  private async loadRecord(id: string): Promise<OnboardingRecord> {
    const record = await this.recordRepo.findOne({ where: { id } });
    if (!record) throw new NotFoundException('Onboarding record not found');
    return record;
  }

  /** Full detail for the HR review screen. Opening a SUBMITTED record marks it under active review. */
  async findOne(id: string) {
    const record = await this.loadRecord(id);
    if (record.status === OnboardStatus.SUBMITTED) {
      record.status = OnboardStatus.HR_REVIEW;
      await this.recordRepo.update(id, { status: OnboardStatus.HR_REVIEW });
    }
    const [response, reviews, forwards] = await Promise.all([
      this.responseRepo.findOne({ where: { onboardingId: id } }),
      this.reviewRepo.find({
        where: { onboardingId: id },
        order: { reviewedAt: 'DESC' },
      }),
      this.forwardRepo.find({
        where: { onboardingId: id },
        order: { createdAt: 'DESC' },
      }),
    ]);
    return { record, response, reviews, forwards };
  }

  async resend(id: string, actor: AuditActor) {
    const record = await this.loadRecord(id);
    if (!RESENDABLE_STATUSES.includes(record.status)) {
      throw new BadRequestException(
        `Cannot resend the invite once onboarding has status "${record.status}"`,
      );
    }
    const invite = await this.sendInviteEmail(record);
    void this.audit.record({
      action: AuditAction.UPDATED,
      entityType: 'onboarding_record',
      entityId: record.id,
      entityLabel: record.onboardingRef,
      actor,
      subjectName: record.tempName,
      summary:
        `${actor.name ?? 'HR'} resent the onboarding invite to ${record.tempName}` +
        (invite.error ? ` — FAILED: ${invite.error}` : ''),
    });
    return {
      ...record,
      inviteDelivered: invite.delivered,
      inviteError: invite.error,
    };
  }

  async review(id: string, dto: ReviewDecisionDto, actor: AuditActor) {
    const record = await this.loadRecord(id);
    if (!REVIEWABLE_STATUSES.includes(record.status)) {
      throw new BadRequestException(
        `Cannot review onboarding with status "${record.status}"`,
      );
    }

    await this.reviewRepo.save(
      this.reviewRepo.create({
        onboardingId: id,
        reviewedById: actor.id!,
        decision: dto.decision,
        comments: dto.comments ?? null,
      }),
    );

    if (dto.decision === OnboardReviewDecision.APPROVED) {
      record.status = OnboardStatus.APPROVED;
      await this.recordRepo.update(id, { status: record.status });
      void this.audit.record({
        action: AuditAction.APPROVED,
        entityType: 'onboarding_record',
        entityId: id,
        entityLabel: record.onboardingRef,
        actor,
        subjectName: record.tempName,
        summary: `${actor.name ?? 'HR'} approved ${record.tempName}'s onboarding submission`,
      });
    } else {
      record.status = OnboardStatus.CHANGES_REQUESTED;
      await this.recordRepo.update(id, { status: record.status });

      // The status change above is already committed, so a failure here must
      // not throw — that would report failure to HR while the candidate is
      // stuck in changes_requested with no idea why. Log it and record it.
      let mailError: string | undefined;
      try {
        // No new password for a correction cycle — the candidate still has the
        // one from their welcome email, and reissuing would invalidate it and
        // strand anyone who had already saved it.
        const { subject, body } = await this.templates.render(
          'onboarding.changes_requested',
          {
            company: this.companyName(),
            name: record.firstName || record.tempName,
            link: this.portalLink(),
            loginId: record.onboardingRef,
            comments: dto.comments ?? '',
          },
        );
        await this.mail.send(record.email, subject, body);
      } catch (err: any) {
        mailError = err?.message ?? 'unknown error';
        this.logger.error(
          `Change-request email for ${record.onboardingRef} could not be sent: ${mailError}`,
        );
      }

      void this.audit.record({
        action: AuditAction.REJECTED,
        entityType: 'onboarding_record',
        entityId: id,
        entityLabel: record.onboardingRef,
        actor,
        subjectName: record.tempName,
        summary:
          `${actor.name ?? 'HR'} requested changes to ${record.tempName}'s onboarding submission` +
          (mailError ? ` — notification email FAILED: ${mailError}` : ''),
      });
    }

    return this.findOne(id);
  }

  fieldCatalog() {
    return {
      fields: Object.entries(ONBOARD_FIELD_CATALOG).map(([key, { label }]) => ({
        key,
        label,
      })),
      defaultsByDepartment: DEFAULT_DEPARTMENT_FIELDS,
    };
  }

  async forward(id: string, dto: ForwardDecisionDto, actor: AuditActor) {
    const record = await this.loadRecord(id);
    if (record.status !== OnboardStatus.APPROVED) {
      throw new BadRequestException(
        `Cannot forward onboarding with status "${record.status}" — it must be Approved first`,
      );
    }

    // Validate every recipient BEFORE persisting anything — a bad id must
    // abort the whole batch, not partially forward.
    for (const entry of dto.forwards) {
      await this.users.findOne(entry.recipientUserId);
    }

    // All-or-nothing: the forward rows and the record's status transition
    // commit together, so a mid-batch failure can never leave the record
    // Approved with only some of the forwards recorded.
    const savedForwards = await this.dataSource.transaction(async (manager) => {
      const forwardRepo = manager.getRepository(OnboardingForward);
      const recordRepo = manager.getRepository(OnboardingRecord);
      const rows = await forwardRepo.save(
        dto.forwards.map((entry) =>
          forwardRepo.create({
            onboardingId: id,
            department: entry.department,
            recipientUserId: entry.recipientUserId,
            fieldsShared: entry.fieldsShared,
          }),
        ),
      );
      await recordRepo.update(id, { status: OnboardStatus.FORWARDED });
      return rows;
    });

    void this.audit.record({
      action: AuditAction.ASSIGNED,
      entityType: 'onboarding_record',
      entityId: id,
      entityLabel: record.onboardingRef,
      actor,
      subjectName: record.tempName,
      summary: `${actor.name ?? 'HR'} forwarded ${record.tempName}'s onboarding info to ${dto.forwards.map((f) => f.department).join(', ')}`,
    });

    // Delivery is best-effort and happens after the transaction commits —
    // network calls don't belong inside a DB transaction, and each row
    // already has its own PENDING/SENT/FAILED tracking picked up by
    // NotificationsService's existing retry cron on failure.
    const response = await this.responseRepo.findOne({
      where: { onboardingId: id },
    });
    let reportingManagerName: string | undefined;
    if (record.reportingManagerId) {
      const mgr = await this.employees
        .findOne(record.reportingManagerId)
        .catch(() => null);
      reportingManagerName = mgr
        ? `${mgr.firstName} ${mgr.lastName}`
        : undefined;
    }

    for (const row of savedForwards) {
      const fieldText = renderFieldsForNotification(row.fieldsShared, {
        record,
        response,
        reportingManagerName,
      });
      const body =
        fieldText ||
        `${record.tempName}'s onboarding information has been shared with your team.`;
      const notification = await this.notifications.createPendingForUser(
        row.recipientUserId,
        `Onboarding info: ${record.tempName}`,
        body,
        NotificationType.ONBOARD_ROUTED,
      );
      await this.notifications.dispatch(notification);
      await this.forwardRepo.update(row.id, {
        notificationId: notification.id,
        status:
          notification.status === NotificationStatus.SENT
            ? OnboardForwardStatus.SENT
            : OnboardForwardStatus.FAILED,
        sentAt: notification.sentAt ?? undefined,
      });
    }

    return this.findOne(id);
  }

  async complete(id: string, actor: AuditActor) {
    const record = await this.loadRecord(id);
    if (record.status !== OnboardStatus.FORWARDED) {
      throw new BadRequestException(
        `Cannot complete onboarding with status "${record.status}" — it must be Forwarded first`,
      );
    }
    await this.recordRepo.update(id, { status: OnboardStatus.COMPLETED });
    void this.audit.record({
      action: AuditAction.UPDATED,
      entityType: 'onboarding_record',
      entityId: id,
      entityLabel: record.onboardingRef,
      actor,
      subjectName: record.tempName,
      summary: `${actor.name ?? 'HR'} marked ${record.tempName}'s onboarding as completed`,
    });
    return this.findOne(id);
  }
}
