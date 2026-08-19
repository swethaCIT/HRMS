import {
  BadRequestException,
  Injectable,
  InternalServerErrorException,
  Logger,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { ConfigService } from '@nestjs/config';
import {
  OnboardingRecord,
  OnboardEmployeeType,
  OnboardStatus,
} from './entities/onboarding-record.entity';
import {
  OnboardingFormResponse,
  OnboardDocumentMeta,
} from './entities/onboarding-form-response.entity';
import { PublicSubmitFormDto } from './dto/public-submit-form.dto';
import {
  SectionPayloads,
  SubmissionValidation,
  describeValidation,
  requiredDocumentsFor,
  sectionsFor,
  validateSubmission,
} from './onboarding-submission.validator';
import {
  buildSubmissionSummary,
  renderSummaryText,
} from './onboarding-submission.summary';
import { buildSubmissionPdf } from './onboarding-pdf';
import { StorageService } from '../storage/storage.service';
import { NotificationsService } from '../notifications/notifications.service';
import { NotificationType } from '../notifications/entities/notification.entity';
import { EmployeesService } from '../employees/employees.service';
import { AuditService } from '../audit/audit.service';
import { AuditAction } from '../audit/entities/audit-log.entity';
import { errorMessage } from '../common/utils/errors';

/** Statuses in which the candidate may still view/edit the form via their link. Everything else is read-only (already submitted and awaiting/past review). */
const EDITABLE_STATUSES = [
  OnboardStatus.INVITATION_SENT,
  OnboardStatus.LINK_OPENED,
  OnboardStatus.FORM_IN_PROGRESS,
  OnboardStatus.CHANGES_REQUESTED,
];

export type OnboardDocumentCategory =
  (typeof ONBOARD_DOCUMENT_CATEGORIES)[number];

export const ONBOARD_DOCUMENT_CATEGORIES = [
  'photo',
  'aadhaar',
  'pan',
  'education_certificate',
  'experience_certificate',
  'relieving_letter',
  'payslip',
  'employment_proof',
  'other',
] as const;

/**
 * Narrows an arbitrary request string to a known category. A type guard rather
 * than a cast, so `category` is genuinely one of the nine below by the time it
 * reaches storage — the previous `as any` asserted that without checking it.
 */
function isDocumentCategory(value: string): value is OnboardDocumentCategory {
  return (ONBOARD_DOCUMENT_CATEGORIES as readonly string[]).includes(value);
}

/** Strips internal storage keys before anything leaves the public API. */
function sanitizeDocuments(
  docs: OnboardDocumentMeta[],
): Omit<OnboardDocumentMeta, 'storagePath'>[] {
  return docs.map(({ storagePath: _storagePath, ...rest }) => rest);
}

@Injectable()
export class OnboardNotifyPublicService {
  private readonly logger = new Logger(OnboardNotifyPublicService.name);

  constructor(
    @InjectRepository(OnboardingRecord)
    private readonly recordRepo: Repository<OnboardingRecord>,
    @InjectRepository(OnboardingFormResponse)
    private readonly responseRepo: Repository<OnboardingFormResponse>,
    private readonly storage: StorageService,
    private readonly notifications: NotificationsService,
    private readonly employees: EmployeesService,
    private readonly audit: AuditService,
    private readonly config: ConfigService,
  ) {}

  private companyName(): string {
    return this.config.get<string>('COMPANY_NAME') || 'HRMS';
  }

  private async ensureResponse(
    onboardingId: string,
  ): Promise<OnboardingFormResponse> {
    let response = await this.responseRepo.findOne({ where: { onboardingId } });
    if (!response) {
      response = await this.responseRepo.save(
        this.responseRepo.create({ onboardingId, documents: [] }),
      );
    }
    return response;
  }

  /**
   * The exact field and document requirements for this candidate. The portal
   * renders its form from this rather than hardcoding a copy — otherwise the
   * two drift and the candidate is refused for a field the UI never showed
   * them.
   */
  private requirements(record: OnboardingRecord) {
    return {
      sections: sectionsFor(record.employeeType).map((section) => ({
        key: section.key,
        label: section.label,
        fields: section.fields.map(({ key, label, required }) => ({
          key,
          label,
          required: !!required,
        })),
      })),
      documents: requiredDocumentsFor(record.employeeType).map(
        ({ category, label }) => ({ category, label, required: true }),
      ),
    };
  }

  /** GET data for the public form. Advances the record through LINK_OPENED/FORM_IN_PROGRESS as a side effect of the candidate actually loading it. */
  async getData(record: OnboardingRecord) {
    let status = record.status;
    if (status === OnboardStatus.INVITATION_SENT)
      status = OnboardStatus.LINK_OPENED;
    else if (status === OnboardStatus.LINK_OPENED)
      status = OnboardStatus.FORM_IN_PROGRESS;
    if (status !== record.status) {
      await this.recordRepo.update(record.id, { status });
    }

    const response = await this.responseRepo.findOne({
      where: { onboardingId: record.id },
    });

    return {
      record: {
        onboardingRef: record.onboardingRef,
        tempName: record.tempName,
        firstName: record.firstName,
        lastName: record.lastName,
        employeeType: record.employeeType,
        expectedJoiningDate: record.expectedJoiningDate,
        department: record.department,
        designation: record.designation,
      },
      response: response
        ? {
            personalDetails: response.personalDetails,
            contactInfo: response.contactInfo,
            emergencyContact: response.emergencyContact,
            education: response.education,
            bankDetails: response.bankDetails,
            employmentHistory: response.employmentHistory,
            documents: sanitizeDocuments(response.documents ?? []),
          }
        : null,
      requirements: this.requirements(record),
      status,
      editable: EDITABLE_STATUSES.includes(status),
    };
  }

  private assertEditable(record: OnboardingRecord): void {
    if (!EDITABLE_STATUSES.includes(record.status)) {
      throw new BadRequestException(
        'This onboarding form has already been submitted and can no longer be edited.',
      );
    }
  }

  /** Only the sections that belong to this candidate — a fresher's employmentHistory is never persisted, so it is never validated either. */
  private payloadOf(
    record: OnboardingRecord,
    dto: PublicSubmitFormDto,
  ): SectionPayloads {
    return {
      personalDetails: dto.personalDetails,
      contactInfo: dto.contactInfo,
      emergencyContact: dto.emergencyContact,
      education: dto.education,
      bankDetails: dto.bankDetails,
      employmentHistory:
        record.employeeType === OnboardEmployeeType.EXPERIENCED
          ? dto.employmentHistory
          : undefined,
    };
  }

  /**
   * Dry run of the submit gate. The portal calls this to drive its own
   * "what is still missing" UI without committing anything or advancing the
   * record's status — so a candidate checking their progress does not
   * accidentally file an incomplete submission.
   */
  async validate(
    record: OnboardingRecord,
    dto: PublicSubmitFormDto,
  ): Promise<SubmissionValidation & { problems: string[] }> {
    const response = await this.responseRepo.findOne({
      where: { onboardingId: record.id },
    });
    const result = validateSubmission(
      record.employeeType,
      this.payloadOf(record, dto),
      response?.documents ?? [],
    );
    return { ...result, problems: describeValidation(result) };
  }

  async submit(record: OnboardingRecord, dto: PublicSubmitFormDto) {
    this.assertEditable(record);

    const existing = await this.ensureResponse(record.id);
    const payload = this.payloadOf(record, dto);

    // Gate before writing anything. Documents come from the stored row, not the
    // request: they are uploaded one at a time through /documents, so the
    // submit payload has no say in which files are on file.
    const incoming = validateSubmission(
      record.employeeType,
      payload,
      existing.documents ?? [],
    );
    if (!incoming.complete) {
      throw new BadRequestException({
        message:
          'Your onboarding form is not complete yet. Please fix the items listed and submit again.',
        problems: describeValidation(incoming),
        missingFields: incoming.missingFields,
        invalidFields: incoming.invalidFields,
        missingDocuments: incoming.missingDocuments,
      });
    }

    await this.responseRepo.update(existing.id, {
      personalDetails: dto.personalDetails,
      contactInfo: dto.contactInfo,
      emergencyContact: dto.emergencyContact,
      education: dto.education,
      bankDetails: dto.bankDetails,
      // Never persisted for freshers, regardless of what the client sends.
      employmentHistory:
        record.employeeType === OnboardEmployeeType.EXPERIENCED
          ? (dto.employmentHistory ?? null)
          : null,
      submittedAt: new Date(),
    });

    // Read back and re-check what is actually in the table, rather than
    // trusting the UPDATE's own report. This is the point of the exercise: HR
    // must never be told a submission is ready for review unless every section
    // and document is genuinely stored and readable.
    const saved = await this.responseRepo.findOne({
      where: { onboardingId: record.id },
    });
    const stored = saved
      ? validateSubmission(
          record.employeeType,
          {
            personalDetails: saved.personalDetails,
            contactInfo: saved.contactInfo,
            emergencyContact: saved.emergencyContact,
            education: saved.education,
            bankDetails: saved.bankDetails,
            employmentHistory: saved.employmentHistory,
          },
          saved.documents ?? [],
        )
      : null;

    if (!saved?.submittedAt || !stored?.complete) {
      // Deliberately BEFORE the status flip, so the record is still editable and
      // the candidate can simply submit again. Flipping first and failing here
      // would lock them out of a form that never saved.
      this.logger.error(
        `Onboarding ${record.onboardingRef}: submission did not persist completely — ` +
          `${stored ? describeValidation(stored).join('; ') : 'no form response row found'}`,
      );
      throw new InternalServerErrorException(
        'We could not save your submission completely. Nothing has been sent to HR — please try submitting again.',
      );
    }

    await this.recordRepo.update(record.id, {
      status: OnboardStatus.SUBMITTED,
    });

    // Everything past this point is best-effort: the submission is committed, so
    // a failure to build the PDF or reach the mail server must not surface to
    // the candidate as a failed submit. Same doctrine as OnboardNotifyService's
    // MailOutcome.
    await this.announceSubmission(record, saved);

    return this.getData(
      await this.recordRepo.findOneOrFail({ where: { id: record.id } }),
    );
  }

  /**
   * Tells the HR user who created the record that the candidate is done, with
   * the full submission inline and the PDF sheet attached.
   *
   * Recipient is `createdById` — the person who actually sent the invite, which
   * is what was asked for: the notification goes back to whoever started this
   * candidate, not to every HR user.
   */
  private async announceSubmission(
    record: OnboardingRecord,
    response: OnboardingFormResponse,
  ): Promise<void> {
    let reportingManagerName: string | null = null;
    if (record.reportingManagerId) {
      const manager = await this.employees
        .findOne(record.reportingManagerId)
        .catch(() => null);
      reportingManagerName = manager
        ? `${manager.firstName} ${manager.lastName}`
        : null;
    }

    const summary = buildSubmissionSummary(record, response, {
      reportingManagerName,
    });

    let pdf: Buffer | null = null;
    let pdfPath: string | null = null;
    try {
      pdf = buildSubmissionPdf(summary, { company: this.companyName() });
      // Upload is separate from generation on purpose: with storage
      // unconfigured (dev, or a missing service role key) the buffer is still
      // attached to the email, so HR is not left without the sheet.
      if (this.storage.enabled) {
        pdfPath = await this.storage.uploadFile(
          `onboarding/${record.id}/submission-${record.onboardingRef}.pdf`,
          pdf,
          'application/pdf',
        );
        await this.responseRepo.update(response.id, {
          submissionPdfPath: pdfPath,
        });
      }
    } catch (err: unknown) {
      this.logger.error(
        `Onboarding ${record.onboardingRef}: submission PDF could not be prepared: ${errorMessage(err)}`,
      );
    }

    const body = [
      `${record.tempName} has completed and submitted their onboarding form.`,
      '',
      `Reference: ${record.onboardingRef}`,
      pdf
        ? 'The full submission is below, and attached as a PDF.'
        : 'The full submission is below.',
      'Open Onboard Notify in the app to review, request changes, or approve and forward it.',
      '',
      renderSummaryText(summary),
    ].join('\n');

    try {
      const notification = await this.notifications.createPendingForUser(
        record.createdById,
        `Onboarding submitted: ${record.tempName} (${record.onboardingRef})`,
        body,
        NotificationType.ONBOARD_SUBMITTED,
      );
      await this.notifications.dispatch(
        notification,
        pdf
          ? [
              {
                filename: `onboarding-${record.onboardingRef}.pdf`,
                content: pdf,
                contentType: 'application/pdf',
              },
            ]
          : undefined,
      );
    } catch (err: unknown) {
      this.logger.error(
        `Onboarding ${record.onboardingRef}: HR notification failed: ${errorMessage(err)}`,
      );
    }

    void this.audit.record({
      action: AuditAction.UPDATED,
      entityType: 'onboarding_record',
      entityId: record.id,
      entityLabel: record.onboardingRef,
      subjectName: record.tempName,
      summary:
        `${record.tempName} submitted their onboarding form (${record.onboardingRef})` +
        (pdfPath ? ' — submission PDF stored' : ''),
    });
  }

  async uploadDocument(
    record: OnboardingRecord,
    file: {
      originalname: string;
      buffer: Buffer;
      mimetype: string;
      size: number;
    },
    category: string,
  ) {
    this.assertEditable(record);
    if (!isDocumentCategory(category)) {
      throw new BadRequestException(`Unknown document category "${category}"`);
    }

    const storagePath = await this.storage.uploadFile(
      `onboarding/${record.id}/${Date.now()}-${file.originalname}`,
      file.buffer,
      file.mimetype,
    );

    const response = await this.ensureResponse(record.id);
    // Appends — a category can legitimately hold several files (the experienced
    // hire is asked for three payslips), so uploading one must not replace the
    // ones already there.
    const documents = [
      ...(response.documents ?? []),
      {
        storagePath,
        name: file.originalname,
        category,
        mimeType: file.mimetype,
        size: file.size,
        uploadedAt: new Date().toISOString(),
      },
    ];
    await this.responseRepo.update(response.id, { documents });

    return sanitizeDocuments(documents);
  }
}
