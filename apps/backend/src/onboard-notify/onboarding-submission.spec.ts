import {
  OnboardEmployeeType,
  OnboardingRecord,
} from './entities/onboarding-record.entity';
import {
  OnboardDocumentMeta,
  OnboardingFormResponse,
} from './entities/onboarding-form-response.entity';
import {
  SectionPayloads,
  validateSubmission,
} from './onboarding-submission.validator';
import {
  buildSubmissionSummary,
  renderSummaryText,
} from './onboarding-submission.summary';
import { buildSubmissionPdf } from './onboarding-pdf';

/**
 * Covers the submit gate and the sheet HR receives.
 *
 * The PDF assertions are structural rather than visual — a viewer cannot be
 * driven from a unit test, but a byte-exact xref table, matching stream
 * lengths and in-margin text placement are the things that actually make the
 * difference between a file that opens and one that does not, and they are the
 * things a hand-written PDF writer gets wrong when edited later.
 */

const docsFor = (categories: string[]): OnboardDocumentMeta[] =>
  categories.map((category) => ({
    storagePath: `onboarding/x/${category}.pdf`,
    name: `${category}.pdf`,
    category,
    mimeType: 'application/pdf',
    size: 120_000,
    uploadedAt: '2026-08-18T09:00:00.000Z',
  }));

const FRESHER_DOCS = ['photo', 'aadhaar', 'pan', 'education_certificate'];
const EXPERIENCED_DOCS = [
  ...FRESHER_DOCS,
  'experience_certificate',
  'relieving_letter',
  'payslip',
];

const completePayload = (): SectionPayloads => ({
  personalDetails: {
    dateOfBirth: '1999-04-12',
    gender: 'female',
    maritalStatus: 'single',
    fatherName: 'R Raghavan',
  },
  contactInfo: {
    currentAddress: '12 Nungambakkam High Road',
    permanentAddress: 'Same as current',
    city: 'Chennai',
    state: 'Tamil Nadu',
    pincode: '600034',
  },
  emergencyContact: {
    name: 'Lakshmi Raghavan',
    relation: 'mother',
    phone: '+91 98765 43210',
  },
  education: {
    highestQualification: 'B.E. Computer Science',
    institution: 'Anna University',
    yearOfPassing: '2021',
  },
  bankDetails: {
    accountHolderName: 'Priya Raghavan',
    bankName: 'HDFC Bank',
    accountNumber: '50100123456789',
    ifsc: 'hdfc0001234',
  },
  employmentHistory: {
    previousCompany: 'Zoho Corporation',
    previousDesignation: 'Software Engineer',
    totalExperience: '3 years 4 months',
    noticePeriod: '60 days',
  },
});

const record = (overrides: Partial<OnboardingRecord> = {}): OnboardingRecord =>
  ({
    id: 'e6f1c0de-0000-4000-8000-000000000001',
    onboardingRef: 'OBN-20260818-A3F91C',
    tempName: 'Priya Raghavan',
    firstName: 'Priya',
    lastName: 'Raghavan',
    mobile: '9876543210',
    email: 'priya@example.com',
    employeeType: OnboardEmployeeType.EXPERIENCED,
    expectedJoiningDate: new Date('2026-09-01'),
    department: 'Engineering',
    designation: 'Senior Software Engineer',
    status: 'submitted',
    createdById: 'hr-user',
    ...overrides,
  }) as unknown as OnboardingRecord;

const response = (
  overrides: Partial<OnboardingFormResponse> = {},
): OnboardingFormResponse =>
  ({
    id: 'resp-1',
    onboardingId: 'e6f1c0de-0000-4000-8000-000000000001',
    ...completePayload(),
    documents: docsFor(EXPERIENCED_DOCS),
    submittedAt: new Date('2026-08-18T09:12:44Z'),
    submissionPdfPath: null,
    ...overrides,
  }) as unknown as OnboardingFormResponse;

describe('validateSubmission', () => {
  it('accepts a fresher who filled everything in', () => {
    const result = validateSubmission(
      OnboardEmployeeType.FRESHER,
      completePayload(),
      docsFor(FRESHER_DOCS),
    );
    expect(result.complete).toBe(true);
  });

  it('does not ask a fresher for employment history or experienced-only documents', () => {
    const payload = completePayload();
    delete payload.employmentHistory;
    const result = validateSubmission(
      OnboardEmployeeType.FRESHER,
      payload,
      docsFor(FRESHER_DOCS),
    );
    expect(result.complete).toBe(true);
  });

  it('requires employment history and the extra documents from an experienced hire', () => {
    const payload = completePayload();
    delete payload.employmentHistory;
    const result = validateSubmission(
      OnboardEmployeeType.EXPERIENCED,
      payload,
      docsFor(FRESHER_DOCS),
    );
    expect(result.complete).toBe(false);
    expect(result.missingFields.map((f) => f.field)).toEqual(
      expect.arrayContaining(['previousCompany', 'noticePeriod']),
    );
    expect(result.missingDocuments.map((d) => d.category)).toEqual([
      'experience_certificate',
      'relieving_letter',
      'payslip',
    ]);
  });

  it('treats a whitespace-only answer as unanswered', () => {
    const payload = completePayload();
    payload.personalDetails = {
      ...payload.personalDetails,
      fatherName: '   ',
    };
    const result = validateSubmission(
      OnboardEmployeeType.FRESHER,
      payload,
      docsFor(FRESHER_DOCS),
    );
    expect(result.complete).toBe(false);
    expect(result.missingFields.map((f) => f.field)).toContain('fatherName');
  });

  it('leaves optional fields alone when they are blank', () => {
    const payload = completePayload();
    payload.contactInfo = { ...payload.contactInfo, alternateMobile: '' };
    expect(
      validateSubmission(
        OnboardEmployeeType.FRESHER,
        payload,
        docsFor(FRESHER_DOCS),
      ).complete,
    ).toBe(true);
  });

  it.each([
    ['ifsc', 'NOTANIFSC', 'bankDetails'],
    ['accountNumber', '12345', 'bankDetails'],
    ['pincode', '060034', 'contactInfo'],
    ['yearOfPassing', '1849', 'education'],
  ])('rejects a malformed %s', (field, value, section) => {
    const payload = completePayload() as Record<
      string,
      Record<string, unknown>
    >;
    payload[section] = { ...payload[section], [field]: value };
    const result = validateSubmission(
      OnboardEmployeeType.FRESHER,
      payload,
      docsFor(FRESHER_DOCS),
    );
    expect(result.complete).toBe(false);
    expect(result.invalidFields.map((f) => f.field)).toContain(field);
  });

  it('rejects a date of birth that is in the future or implausibly recent', () => {
    for (const dateOfBirth of ['2030-01-01', '2024-01-01']) {
      const payload = completePayload();
      payload.personalDetails = { ...payload.personalDetails, dateOfBirth };
      const result = validateSubmission(
        OnboardEmployeeType.FRESHER,
        payload,
        docsFor(FRESHER_DOCS),
      );
      expect(result.invalidFields.map((f) => f.field)).toContain('dateOfBirth');
    }
  });

  it('accepts a phone number however the candidate punctuates it', () => {
    for (const phone of ['9876543210', '+91 98765 43210', '(98765)-43210']) {
      const payload = completePayload();
      payload.emergencyContact = { ...payload.emergencyContact, phone };
      expect(
        validateSubmission(
          OnboardEmployeeType.FRESHER,
          payload,
          docsFor(FRESHER_DOCS),
        ).complete,
      ).toBe(true);
    }
  });
});

describe('buildSubmissionSummary', () => {
  it('renders every section a candidate answered', () => {
    const summary = buildSubmissionSummary(record(), response(), {
      reportingManagerName: 'Arun Kumar',
    });
    expect(summary.sections).toHaveLength(6);
    expect(summary.missingDocuments).toEqual([]);

    const text = renderSummaryText(summary);
    expect(text).toContain('Zoho Corporation');
    expect(text).toContain('Arun Kumar');
    expect(text).toContain('OBN-20260818-A3F91C');
  });

  it('marks unanswered optional fields rather than dropping the row', () => {
    const text = renderSummaryText(
      buildSubmissionSummary(record(), response()),
    );
    expect(text).toContain('Blood Group: Not provided');
  });

  it('reports documents that were never uploaded', () => {
    const summary = buildSubmissionSummary(
      record(),
      response({ documents: docsFor(['photo']) }),
    );
    expect(summary.missingDocuments).toContain('PAN card');
  });
});

describe('buildSubmissionPdf', () => {
  const pdf = () =>
    buildSubmissionPdf(
      buildSubmissionSummary(record(), response(), {
        reportingManagerName: 'Arun Kumar',
      }),
      { company: 'Prodapt', generatedAt: new Date('2026-08-18T10:00:00Z') },
    );

  it('produces a file with a PDF header and trailer', () => {
    const buffer = pdf();
    expect(buffer.subarray(0, 8).toString('latin1')).toBe('%PDF-1.4');
    expect(buffer.subarray(-6).toString('latin1').trim()).toBe('%%EOF');
  });

  it('writes an xref table whose every offset lands on its object', () => {
    const raw = pdf().toString('latin1');
    // Matched rather than sliced-and-trimmed: %%EOF follows the offset on the
    // next line, so trimming yields "123456\n%%EOF" and Number() gives NaN.
    const trailer = /startxref\n(\d+)\n%%EOF/.exec(raw);
    expect(trailer).not.toBeNull();
    const startxref = Number(trailer![1]);
    expect(raw.slice(startxref, startxref + 4)).toBe('xref');

    const header = /^xref\n0 (\d+)\n/.exec(raw.slice(startxref));
    expect(header).not.toBeNull();
    const count = Number(header![1]);
    const entriesAt = startxref + header![0].length;

    for (let i = 1; i < count; i++) {
      const entry = raw.substr(entriesAt + i * 20, 20);
      // Every entry is exactly 20 bytes; a viewer seeks by that fixed stride.
      expect(entry).toMatch(/^\d{10} \d{5} n \n$/);
      const offset = Number(entry.slice(0, 10));
      expect(raw.slice(offset, offset + `${i} 0 obj`.length)).toBe(
        `${i} 0 obj`,
      );
    }
  });

  it('declares a /Length matching each content stream exactly', () => {
    const raw = pdf().toString('latin1');
    const pattern = /<< \/Length (\d+) >>\nstream\n/g;
    let match: RegExpExecArray | null;
    let streams = 0;
    while ((match = pattern.exec(raw))) {
      streams++;
      const start = match.index + match[0].length;
      const end = raw.indexOf('\nendstream', start);
      expect(Buffer.byteLength(raw.slice(start, end), 'latin1')).toBe(
        Number(match[1]),
      );
    }
    expect(streams).toBeGreaterThan(0);
  });

  it('transliterates characters latin1 cannot represent', () => {
    const withSymbols = buildSubmissionPdf(
      buildSubmissionSummary(
        record(),
        response({
          employmentHistory: {
            ...completePayload().employmentHistory,
            lastDrawnCtc: '₹ 18,00,000',
            reasonForLeaving: '“growth” — broader ownership',
          },
        }),
      ),
      { company: 'Prodapt' },
    ).toString('latin1');

    expect(withSymbols).toContain('INR 18,00,000');
    expect(withSymbols).not.toContain('₹');
    expect(withSymbols).not.toContain('“');
  });

  it('wraps long values inside the margins and spills onto a new page', () => {
    const long = buildSubmissionPdf(
      buildSubmissionSummary(
        record(),
        response({
          contactInfo: {
            ...completePayload().contactInfo,
            currentAddress:
              'Flat 4B '.repeat(40) +
              'Supercalifragilisticexpialidocious'.repeat(3),
          },
        }),
      ),
      { company: 'Prodapt' },
    ).toString('latin1');

    const positions = [...long.matchAll(/1 0 0 1 ([\d.]+) ([\d.]+) Tm/g)];
    expect(positions.length).toBeGreaterThan(0);
    for (const [, x, y] of positions) {
      expect(Number(x)).toBeGreaterThanOrEqual(56);
      // Nothing may be drawn below the bottom margin — that is text a reader
      // would never see.
      expect(Number(y)).toBeGreaterThanOrEqual(56);
      expect(Number(x)).toBeLessThan(540);
    }
    expect((long.match(/\/Type \/Page[^s]/g) ?? []).length).toBeGreaterThan(1);
  });
});
