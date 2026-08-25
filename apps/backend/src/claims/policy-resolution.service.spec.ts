import { PolicyResolutionService } from './policy-resolution.service';

describe('PolicyResolutionService', () => {
  const service = new PolicyResolutionService({} as any);

  describe('covers', () => {
    // Expense date must fall within [effectiveFrom, effectiveTo]; open-ended
    // (null effectiveTo) policies must accept any date on/after effectiveFrom.
    it.each([
      ['inside a closed range', '2026-01-01', '2026-06-30', '2026-03-15', true],
      ['on the start boundary', '2026-01-01', '2026-06-30', '2026-01-01', true],
      ['on the end boundary', '2026-01-01', '2026-06-30', '2026-06-30', true],
      ['before the range', '2026-01-01', '2026-06-30', '2025-12-31', false],
      ['after the range', '2026-01-01', '2026-06-30', '2026-07-01', false],
    ])('%s', (_label, from, to, expenseDate, expected) => {
      expect(
        service.covers(
          { effectiveFrom: new Date(from), effectiveTo: new Date(to) },
          new Date(expenseDate),
        ),
      ).toBe(expected);
    });

    it('accepts any date on/after effectiveFrom when effectiveTo is open-ended', () => {
      expect(
        service.covers(
          { effectiveFrom: new Date('2026-07-01'), effectiveTo: null },
          new Date('2099-01-01'),
        ),
      ).toBe(true);
    });
  });

  describe('rangesOverlap', () => {
    // The scenario from the spec: V1 Jan1-Jun30 + V2 Jun15-Dec31 must be
    // rejected (they share Jun15-Jun30); V1 Jan1-Jun30 + V2 Jul1-Dec31 must
    // be accepted (adjacent, no shared day).
    it('rejects two ranges that share a day', () => {
      expect(
        service.rangesOverlap(
          new Date('2026-01-01'),
          new Date('2026-06-30'),
          new Date('2026-06-15'),
          new Date('2026-12-31'),
        ),
      ).toBe(true);
    });

    it('accepts adjacent ranges with no shared day', () => {
      expect(
        service.rangesOverlap(
          new Date('2026-01-01'),
          new Date('2026-06-30'),
          new Date('2026-07-01'),
          new Date('2026-12-31'),
        ),
      ).toBe(false);
    });

    it('treats a null effectiveTo as open-ended and still detects overlap', () => {
      expect(
        service.rangesOverlap(
          new Date('2026-01-01'),
          null,
          new Date('2027-01-01'),
          new Date('2027-06-30'),
        ),
      ).toBe(true);
    });

    it('two open-ended ranges starting on different dates always overlap', () => {
      expect(
        service.rangesOverlap(
          new Date('2026-01-01'),
          null,
          new Date('2030-01-01'),
          null,
        ),
      ).toBe(true);
    });
  });
});
