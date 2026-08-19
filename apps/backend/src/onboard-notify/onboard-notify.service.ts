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
import { buildSubmissionSummary } from './onboarding-submission.summary';
import { buildSubmissionPdf } from './onboarding-pdf';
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
import { errorMessage, isUniqueViolation } from '../common/utils/errors';
import { NotificationsService } from '../notifications/notifications.service';
import { NotificationTemplatesService } from '../notifications/notification-templates.service';
import {
  NotificationType,
  NotificationStatus,
} from '../notifications/entities/notification.entity';
import { MailService } from '../mail/mail.service';
import { StorageService } from '../storage/storage.service';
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
    private readonly storage: StorageService,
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
    // The deployed candidate portal is a separate single-page app (Vercel), not
    // a page this API renders — so the link in the email must point there, and
    // the portal calls back into `/api/v1/onboard-portal/login` and the
    // `/api/v1/onboard-notify/public/:token/*` endpoints with the credentials
    // from this same email.
    //
    // CANDIDATE_PORTAL_URL overrides it for a preview deployment or local
    // portal dev. Falling back to the server-rendered page keeps the flow
    // working with no configuration at all: it must match
    // OnboardPortalController's `onboard-portal` prefix, which is deliberately
    // NOT under `onboard-notify` — the HR controller owns that prefix and
    // declares `@Get(':id')` on it, which would shadow the route.
    const portal = this.config.get<string>('CANDIDATE_PORTAL_URL');
    return portal
      ? `${portal.replace(/\/+$/, '')}/login`
      : `${this.baseUrl()}/api/v1/onboard-portal`;
  }

  private inviteTemplateKey(type: OnboardEmployeeType): string {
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
      const key = this.inviteTemplateKey(record.employeeType);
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
    } catch (err: unknown) {
      // Most likely the template row is missing — NotificationTemplatesService
      // throws rather than returning null. Swallow it here on purpose; see
      // MailOutcome. The record survives and HR can hit Resend.
      const message = errorMessage(err);
      this.logger.error(
        `Onboarding invite for ${record.onboardingRef} could not be sent: ${message}`,
      );
      return { delivered: false, error: message };
    }
  }

  /** `OBN-<yyyymmdd>-<6 hex>`. Safe to show in UI and email — never the token. */
  private newRef(): string {
    return `OBN-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${randomBytes(3).toString('hex').toUpperCase()}`;
  }

  /**
   * The shape an onboarding record leaves this service in.
   *
   * An explicit whitelist, not `{ ...record }`. `passwordHash` carries
   * `select: false`, which keeps it out of `find()` results — but the object
   * returned by `save()` is not a find result, so spreading it put a
   * `passwordHash` key straight into the HTTP response. It is `null` today only
   * because OnboardingCredentialsService issues the password with `update()`
   * rather than mutating this instance; changing that one call to `save()` would
   * publish the bcrypt hash to any HR client, with nothing in the type system
   * objecting. The API harness flags the key's mere presence for that reason.
   *
   * The portal lockout counters are dropped too — they are internal
   * brute-force state, not information a caller needs.
   */
  private present(record: OnboardingRecord) {
    return {
      id: record.id,
      onboardingRef: record.onboardingRef,
      tempName: record.tempName,
      firstName: record.firstName,
      lastName: record.lastName,
      mobile: record.mobile,
      email: record.email,
      employeeType: record.employeeType,
      expectedJoiningDate: record.expectedJoiningDate,
      department: record.department,
      designation: record.designation,
      reportingManagerId: record.reportingManagerId,
      status: record.status,
      createdById: record.createdById,
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
    };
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
      } catch (err: unknown) {
        if (!isUniqueViolation(err, 'onboardingRef') || attempt === 4)
          throw err;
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
      ...this.present(record!),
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
      ...this.present(record),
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
      } catch (err: unknown) {
        mailError = errorMessage(err);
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
    const reportingManagerName = await this.reportingManagerName(record);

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

  /** Resolves the reporting manager's display name, or null when unset/deleted. Used by both the forward bodies and the PDF sheet. */
  private async reportingManagerName(
    record: OnboardingRecord,
  ): Promise<string | null> {
    if (!record.reportingManagerId) return null;
    const manager = await this.employees
      .findOne(record.reportingManagerId)
      .catch(() => null);
    return manager ? `${manager.firstName} ${manager.lastName}` : null;
  }

  /**
   * A short-lived signed URL for the candidate's submission sheet.
   *
   * Regenerates and stores the PDF when the row has none — submissions that
   * predate the column were deliberately not backfilled by the migration, and
   * a sheet is also absent when Supabase Storage was unreachable at submit
   * time. Either way HR gets a document instead of a dead button.
   */
  async submissionPdf(id: string) {
    const record = await this.loadRecord(id);
    const response = await this.responseRepo.findOne({
      where: { onboardingId: id },
    });
    if (!response?.submittedAt) {
      throw new NotFoundException(
        'This candidate has not submitted their onboarding form yet.',
      );
    }

    let path = response.submissionPdfPath;
    if (!path) {
      const summary = buildSubmissionSummary(record, response, {
        reportingManagerName: await this.reportingManagerName(record),
      });
      path = await this.storage.uploadFile(
        `onboarding/${record.id}/submission-${record.onboardingRef}.pdf`,
        buildSubmissionPdf(summary, { company: this.companyName() }),
        'application/pdf',
      );
      await this.responseRepo.update(response.id, { submissionPdfPath: path });
    }

    // Ten minutes: long enough to open and save, short enough that a URL
    // forwarded out of an inbox stops working. Same reasoning as the signed
    // URLs employee documents are served with.
    const expiresIn = 600;
    return {
      url: await this.storage.getSignedUrl(path, expiresIn),
      expiresIn,
      filename: `onboarding-${record.onboardingRef}.pdf`,
    };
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
