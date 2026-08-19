import { OnboardEmployeeType } from './entities/onboarding-record.entity';
import {
  OnboardDocumentMeta,
  OnboardingFormResponse,
} from './entities/onboarding-form-response.entity';

/**
 * What "the candidate filled everything in" actually means.
 *
 * The section payloads themselves stay loosely-typed jsonb (see
 * PublicSubmitFormDto for why), so completeness cannot be expressed as
 * class-validator decorators on the DTO. It is declared here instead, in one
 * place, and used for three things that must never disagree:
 *
 *   1. the dry-run `/validate` endpoint the portal calls to drive its UI,
 *   2. the hard gate in OnboardNotifyPublicService.submit(),
 *   3. the section/row order of the HR summary and the generated PDF.
 *
 * Anything not marked `required` is collected and shown when present but never
 * blocks a submit — the mandatory set is what matters, and a submit should not
 * be refused over a blood group.
 */

export interface FieldSpec {
  key: string;
  label: string;
  required?: boolean;
  /** Returns an error message when the value is malformed. Only consulted for non-empty values. */
  validate?: (value: string) => string | undefined;
}

export interface SectionSpec {
  key: keyof Pick<
    OnboardingFormResponse,
    | 'personalDetails'
    | 'contactInfo'
    | 'emergencyContact'
    | 'education'
    | 'bankDetails'
    | 'employmentHistory'
  >;
  label: string;
  fields: FieldSpec[];
  /** Skipped entirely for freshers — matches submit()'s refusal to persist it. */
  experiencedOnly?: boolean;
}

const dateOfBirth = (value: string): string | undefined => {
  const dob = new Date(value);
  if (Number.isNaN(dob.getTime())) return 'is not a valid date';
  if (dob > new Date()) return 'cannot be in the future';
  const years = (Date.now() - dob.getTime()) / (365.25 * 24 * 60 * 60 * 1000);
  if (years < 15) return 'must be at least 15 years ago';
  if (years > 100) return 'is not a plausible date of birth';
  return undefined;
};

/** Accepts the shapes people actually type: +91, spaces, dashes, brackets. */
const phone = (value: string): string | undefined => {
  const digits = value.replace(/[\s+\-()]/g, '').replace(/^91(?=\d{10}$)/, '');
  return /^[0-9]{10}$/.test(digits)
    ? undefined
    : 'must be a 10-digit phone number';
};

const pincode = (value: string): string | undefined =>
  /^[1-9][0-9]{5}$/.test(value.trim()) ? undefined : 'must be 6 digits';

/** Standard RBI format: 4-letter bank code, 0, then 6 alphanumerics. */
const ifsc = (value: string): string | undefined =>
  /^[A-Z]{4}0[A-Z0-9]{6}$/.test(value.trim().toUpperCase())
    ? undefined
    : 'must look like HDFC0001234';

const accountNumber = (value: string): string | undefined =>
  /^[0-9]{9,18}$/.test(value.replace(/\s/g, ''))
    ? undefined
    : 'must be 9 to 18 digits';

const passingYear = (value: string): string | undefined => {
  const n = Number(value);
  if (!Number.isInteger(n)) return 'must be a four-digit year';
  if (n < 1950 || n > new Date().getFullYear() + 6)
    return 'is not a plausible year';
  return undefined;
};

export const SUBMISSION_SECTIONS: SectionSpec[] = [
  {
    key: 'personalDetails',
    label: 'Personal Details',
    fields: [
      {
        key: 'dateOfBirth',
        label: 'Date of Birth',
        required: true,
        validate: dateOfBirth,
      },
      { key: 'gender', label: 'Gender', required: true },
      { key: 'maritalStatus', label: 'Marital Status', required: true },
      { key: 'fatherName', label: 'Father Name', required: true },
      { key: 'motherName', label: 'Mother Name' },
      { key: 'nationality', label: 'Nationality' },
      { key: 'bloodGroup', label: 'Blood Group' },
    ],
  },
  {
    key: 'contactInfo',
    label: 'Contact Information',
    fields: [
      { key: 'currentAddress', label: 'Current Address', required: true },
      { key: 'permanentAddress', label: 'Permanent Address', required: true },
      { key: 'city', label: 'City', required: true },
      { key: 'state', label: 'State', required: true },
      { key: 'pincode', label: 'PIN Code', required: true, validate: pincode },
      { key: 'alternateMobile', label: 'Alternate Mobile', validate: phone },
    ],
  },
  {
    key: 'emergencyContact',
    label: 'Emergency Contact',
    fields: [
      { key: 'name', label: 'Contact Name', required: true },
      { key: 'relation', label: 'Relationship', required: true },
      { key: 'phone', label: 'Contact Phone', required: true, validate: phone },
    ],
  },
  {
    key: 'education',
    label: 'Education',
    fields: [
      {
        key: 'highestQualification',
        label: 'Highest Qualification',
        required: true,
      },
      { key: 'institution', label: 'Institution', required: true },
      {
        key: 'yearOfPassing',
        label: 'Year of Passing',
        required: true,
        validate: passingYear,
      },
      { key: 'specialization', label: 'Specialization' },
      { key: 'percentage', label: 'Percentage or CGPA' },
    ],
  },
  {
    key: 'bankDetails',
    label: 'Bank Details',
    fields: [
      {
        key: 'accountHolderName',
        label: 'Account Holder Name',
        required: true,
      },
      { key: 'bankName', label: 'Bank Name', required: true },
      {
        key: 'accountNumber',
        label: 'Account Number',
        required: true,
        validate: accountNumber,
      },
      { key: 'ifsc', label: 'IFSC Code', required: true, validate: ifsc },
      { key: 'branch', label: 'Branch' },
    ],
  },
  {
    key: 'employmentHistory',
    label: 'Previous Employment',
    experiencedOnly: true,
    fields: [
      { key: 'previousCompany', label: 'Previous Company', required: true },
      {
        key: 'previousDesignation',
        label: 'Previous Designation',
        required: true,
      },
      { key: 'totalExperience', label: 'Total Experience', required: true },
      { key: 'noticePeriod', label: 'Notice Period', required: true },
      { key: 'lastDrawnCtc', label: 'Last Drawn CTC' },
      { key: 'reasonForLeaving', label: 'Reason for Leaving' },
    ],
  },
];

export interface DocumentRequirement {
  category: string;
  label: string;
  experiencedOnly?: boolean;
}

/**
 * Document categories that must be on file before a submit is accepted. Every
 * `category` here is also one of ONBOARD_DOCUMENT_CATEGORIES in
 * onboard-notify-public.service.ts — uploads outside that set are rejected at
 * upload time, so a requirement naming an unknown category could never be
 * satisfied. The experienced-hire list is the same one the invite email tells
 * them to have ready (see 1786950000000-OnboardPortalCredentials).
 */
export const REQUIRED_DOCUMENTS: DocumentRequirement[] = [
  { category: 'photo', label: 'Passport-size photograph' },
  { category: 'aadhaar', label: 'Aadhaar card' },
  { category: 'pan', label: 'PAN card' },
  { category: 'education_certificate', label: 'Education certificate' },
  {
    category: 'experience_certificate',
    label: 'Experience certificate',
    experiencedOnly: true,
  },
  {
    category: 'relieving_letter',
    label: 'Relieving letter',
    experiencedOnly: true,
  },
  { category: 'payslip', label: 'Recent payslip', experiencedOnly: true },
];

export interface MissingField {
  section: string;
  sectionLabel: string;
  field: string;
  label: string;
}

export interface InvalidField extends MissingField {
  message: string;
}

export interface SubmissionValidation {
  complete: boolean;
  missingFields: MissingField[];
  invalidFields: InvalidField[];
  missingDocuments: { category: string; label: string }[];
}

/** Whitespace-only, null and undefined are all "not filled in" — a form that posts a single space has not answered. */
function asText(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number' || typeof value === 'boolean')
    return String(value);
  // A multi-select or nested object counts as filled when it is non-empty.
  if (Array.isArray(value)) return value.length ? JSON.stringify(value) : '';
  return Object.keys(value).length ? JSON.stringify(value) : '';
}

/** The sections that apply to this candidate — freshers have no employment history to give. */
export function sectionsFor(type: OnboardEmployeeType): SectionSpec[] {
  return SUBMISSION_SECTIONS.filter(
    (s) => !s.experiencedOnly || type === OnboardEmployeeType.EXPERIENCED,
  );
}

export function requiredDocumentsFor(
  type: OnboardEmployeeType,
): DocumentRequirement[] {
  return REQUIRED_DOCUMENTS.filter(
    (d) => !d.experiencedOnly || type === OnboardEmployeeType.EXPERIENCED,
  );
}

export type SectionPayloads = Partial<
  Record<SectionSpec['key'], Record<string, unknown> | null | undefined>
>;

/**
 * Checks a candidate's payload against the spec above. Pure — it touches no
 * repository, so the dry run and the real submit reach an identical verdict
 * from identical input.
 */
export function validateSubmission(
  employeeType: OnboardEmployeeType,
  payload: SectionPayloads,
  documents: OnboardDocumentMeta[],
): SubmissionValidation {
  const missingFields: MissingField[] = [];
  const invalidFields: InvalidField[] = [];

  for (const section of sectionsFor(employeeType)) {
    const data: Record<string, unknown> = payload[section.key] ?? {};
    for (const field of section.fields) {
      const value = asText(data[field.key]);
      const where = {
        section: section.key,
        sectionLabel: section.label,
        field: field.key,
        label: field.label,
      };
      if (!value) {
        if (field.required) missingFields.push(where);
        continue;
      }
      const problem = field.validate?.(value);
      if (problem) invalidFields.push({ ...where, message: problem });
    }
  }

  const present = new Set((documents ?? []).map((d) => d.category));
  const missingDocuments = requiredDocumentsFor(employeeType)
    .filter((d) => !present.has(d.category))
    .map(({ category, label }) => ({ category, label }));

  return {
    complete:
      !missingFields.length &&
      !invalidFields.length &&
      !missingDocuments.length,
    missingFields,
    invalidFields,
    missingDocuments,
  };
}

/** One line per problem, for an error response body or a log line. */
export function describeValidation(result: SubmissionValidation): string[] {
  return [
    ...result.missingFields.map(
      (f) => `${f.sectionLabel}: ${f.label} is required`,
    ),
    ...result.invalidFields.map(
      (f) => `${f.sectionLabel}: ${f.label} ${f.message}`,
    ),
    ...result.missingDocuments.map((d) => `Document missing: ${d.label}`),
  ];
}
