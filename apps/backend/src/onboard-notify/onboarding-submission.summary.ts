import {
  OnboardingRecord,
  OnboardEmployeeType,
} from './entities/onboarding-record.entity';
import { OnboardingFormResponse } from './entities/onboarding-form-response.entity';
import {
  sectionsFor,
  requiredDocumentsFor,
} from './onboarding-submission.validator';

/**
 * One structured rendering of a completed submission, built once and consumed
 * by both the HR notification body and the PDF. They were previously going to
 * be assembled separately, which is exactly how the email and the attachment
 * drift out of agreement about what the candidate actually said.
 *
 * Field order follows SUBMISSION_SECTIONS, so the PDF, the email and the
 * portal's own form all present the same information in the same order.
 */

export interface SummaryRow {
  label: string;
  value: string;
}

export interface SummarySection {
  label: string;
  rows: SummaryRow[];
}

export interface SubmissionSummary {
  title: string;
  /** Record-level facts (who, which req, when) that precede the form sections. */
  meta: SummaryRow[];
  sections: SummarySection[];
  documents: SummaryRow[];
  /** Requirements with nothing uploaded. Empty for any submission that passed validation. */
  missingDocuments: string[];
}

const NOT_PROVIDED = 'Not provided';

function display(value: unknown): string {
  if (value === null || value === undefined) return NOT_PROVIDED;
  if (typeof value === 'string') return value.trim() || NOT_PROVIDED;
  if (typeof value === 'number' || typeof value === 'boolean')
    return String(value);
  if (Array.isArray(value))
    return value.length
      ? value.map((v) => display(v)).join(', ')
      : NOT_PROVIDED;
  const entries = Object.entries(value as Record<string, unknown>);
  return entries.length
    ? entries.map(([k, v]) => `${k}: ${display(v)}`).join('; ')
    : NOT_PROVIDED;
}

function fmtDate(value: Date | string | null | undefined): string {
  if (!value) return NOT_PROVIDED;
  const date = typeof value === 'string' ? new Date(value) : value;
  return Number.isNaN(date.getTime())
    ? NOT_PROVIDED
    : date.toISOString().slice(0, 10);
}

function fmtBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '';
  const kb = bytes / 1024;
  return kb < 1024 ? `${Math.round(kb)} KB` : `${(kb / 1024).toFixed(1)} MB`;
}

/** Turns a snake_case document category into the label HR reads. */
function categoryLabel(category: string): string {
  return category
    .split('_')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

export function buildSubmissionSummary(
  record: OnboardingRecord,
  response: OnboardingFormResponse | null,
  extras: { reportingManagerName?: string | null } = {},
): SubmissionSummary {
  const meta: SummaryRow[] = [
    { label: 'Candidate', value: record.tempName },
    { label: 'Onboarding Reference', value: record.onboardingRef },
    {
      label: 'Employee Type',
      value:
        record.employeeType === OnboardEmployeeType.FRESHER
          ? 'Fresher'
          : 'Experienced',
    },
    { label: 'Personal Email', value: display(record.email) },
    { label: 'Mobile', value: display(record.mobile) },
    { label: 'Department', value: display(record.department) },
    { label: 'Designation', value: display(record.designation) },
    {
      label: 'Expected Joining Date',
      value: fmtDate(record.expectedJoiningDate),
    },
  ];
  if (extras.reportingManagerName) {
    meta.push({
      label: 'Reporting Manager',
      value: extras.reportingManagerName,
    });
  }
  meta.push({
    label: 'Submitted At',
    value: response?.submittedAt
      ? new Date(response.submittedAt)
          .toISOString()
          .replace('T', ' ')
          .slice(0, 16) + ' UTC'
      : NOT_PROVIDED,
  });

  const sections: SummarySection[] = sectionsFor(record.employeeType).map(
    (section) => {
      const data = (response?.[section.key] ?? {}) as Record<string, unknown>;
      return {
        label: section.label,
        rows: section.fields.map((field) => ({
          label: field.label,
          value: display(data?.[field.key]),
        })),
      };
    },
  );

  const docs = response?.documents ?? [];
  const documents: SummaryRow[] = docs.map((doc) => {
    const size = fmtBytes(doc.size);
    return {
      label: categoryLabel(doc.category),
      value: size ? `${doc.name} (${size})` : doc.name,
    };
  });

  const present = new Set(docs.map((d) => d.category));
  const missingDocuments = requiredDocumentsFor(record.employeeType)
    .filter((d) => !present.has(d.category))
    .map((d) => d.label);

  return {
    title: `Onboarding Submission — ${record.tempName}`,
    meta,
    sections,
    documents,
    missingDocuments,
  };
}

/**
 * Plain text, because MailService has no HTML path and Notification.body is a
 * plain column. Deliberately readable in a mobile push preview: the candidate
 * name and reference land in the first two lines.
 */
export function renderSummaryText(summary: SubmissionSummary): string {
  const block = (heading: string, rows: SummaryRow[]): string =>
    [`${heading}`, ...rows.map((r) => `  ${r.label}: ${r.value}`)].join('\n');

  const parts = [
    block('CANDIDATE', summary.meta),
    ...summary.sections.map((s) => block(s.label.toUpperCase(), s.rows)),
    summary.documents.length
      ? block('DOCUMENTS UPLOADED', summary.documents)
      : 'DOCUMENTS UPLOADED\n  None',
  ];

  if (summary.missingDocuments.length) {
    parts.push(
      [
        'DOCUMENTS STILL MISSING',
        ...summary.missingDocuments.map((d) => `  ${d}`),
      ].join('\n'),
    );
  }

  return parts.join('\n\n');
}
