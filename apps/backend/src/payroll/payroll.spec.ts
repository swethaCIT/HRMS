/**
 * Unit tests for the payslip arithmetic and the payroll state machine.
 *
 * These exist because payroll had no tests at all, and the API harness cannot
 * cover this: it asserts status codes and role permissions, so changing
 * TAX_RATE from 0.1 to 0.01 would leave every one of its 187 assertions green
 * while underpaying tax on every payslip in the company. Money needs assertions
 * on the numbers themselves.
 *
 * The repository is mocked, so this runs without a database.
 */
import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { Payroll, PayrollStatus } from './entities/payroll.entity';
import {
  ALLOWANCE_RATE,
  DEDUCTION_RATE,
  TAX_RATE,
  PayrollService,
  computePayrollBreakdown,
} from './payroll.service';

/** Minimal in-memory stand-in for the Payroll repository. */
function repo(rows: any[] = []) {
  return {
    rows,
    create: jest.fn((data: any) => ({ ...data })),
    save: jest.fn(async (entity: any) => {
      if (!entity.id) entity.id = `payroll-${rows.length + 1}`;
      if (!rows.includes(entity)) rows.push(entity);
      return entity;
    }),
    findOne: jest.fn(
      async (opts: any) => rows.find((r) => r.id === opts?.where?.id) ?? null,
    ),
    find: jest.fn(async () => rows),
  };
}

async function build(rows: any[] = []) {
  const payrollRepo = repo(rows);
  const mod = await Test.createTestingModule({
    providers: [
      PayrollService,
      { provide: getRepositoryToken(Payroll), useValue: payrollRepo },
    ],
  }).compile();
  return { service: mod.get(PayrollService), payrollRepo };
}

/** Every money value must be a whole number of paise — no float dust. */
const isExactToPaise = (v: number) =>
  Math.abs(v * 100 - Math.round(v * 100)) < 1e-9;

describe('computePayrollBreakdown', () => {
  it('applies the documented rates to a round salary', () => {
    const b = computePayrollBreakdown(42000);
    expect(b).toEqual({
      basicSalary: 42000,
      allowances: 8400, // 20%
      deductions: 2100, // 5%
      tax: 4830, // 10% of (42000 + 8400 - 2100)
      netSalary: 43470,
    });
  });

  // Guards the rates themselves. If someone edits a constant, this fails with a
  // clear diff instead of quietly changing everyone's pay.
  it('pins the rates so an edit cannot pass unnoticed', () => {
    expect(ALLOWANCE_RATE).toBe(0.2);
    expect(DEDUCTION_RATE).toBe(0.05);
    expect(TAX_RATE).toBe(0.1);
  });

  it('charges tax on basic + allowances - deductions, not on basic alone', () => {
    const basic = 50000;
    const b = computePayrollBreakdown(basic);
    const taxable = basic + b.allowances - b.deductions;
    expect(b.tax).toBeCloseTo(taxable * TAX_RATE, 2);
    // The wrong-but-plausible simplification would be basic * TAX_RATE.
    expect(b.tax).not.toBeCloseTo(basic * TAX_RATE, 2);
  });

  // The regression this whole file was written for. Rupee-float arithmetic gave
  // allowances of 6666.666000000001 and a net of 34499.996549999996 here, while
  // the decimal(10,2) columns stored the rounded values — so the API response
  // and the database disagreed about what the employee was paid.
  it.each([33333.33, 55555.55, 12345.67, 99999.99, 1000.01, 10.05, 0.01])(
    'returns values exact to paise for a basic of %p',
    (basic) => {
      const b = computePayrollBreakdown(basic);
      for (const [field, value] of Object.entries(b)) {
        expect(isExactToPaise(value)).toBe(true);
        expect(String(value)).not.toMatch(/\.\d{3,}/);
        expect(Number.isFinite(value)).toBe(true);
        expect(field).toBeTruthy();
      }
    },
  );

  // A payslip has to add up using the same figures that are stored and shown.
  // Deriving net from unrounded parts meant the total need not equal the sum of
  // its own line items.
  it.each([42000, 33333.33, 55555.55, 12345.67, 1000.01, 10.05, 7, 0.01])(
    'net equals basic + allowances - deductions - tax for %p',
    (basic) => {
      const b = computePayrollBreakdown(basic);
      const paise = (v: number) => Math.round(v * 100);
      expect(paise(b.netSalary)).toBe(
        paise(b.basicSalary) +
          paise(b.allowances) -
          paise(b.deductions) -
          paise(b.tax),
      );
    },
  );

  it('normalises a basic with sub-paise precision to what the column stores', () => {
    // decimal(10,2) cannot hold a third decimal; the response must agree with it.
    expect(computePayrollBreakdown(1000.005).basicSalary).toBe(1000.01);
    expect(computePayrollBreakdown(1000.004).basicSalary).toBe(1000);
  });

  it('produces all zeros for a zero salary rather than NaN', () => {
    expect(computePayrollBreakdown(0)).toEqual({
      basicSalary: 0,
      allowances: 0,
      deductions: 0,
      tax: 0,
      netSalary: 0,
    });
  });

  it('scales linearly, so a doubled salary doubles the net', () => {
    const single = computePayrollBreakdown(30000);
    const double = computePayrollBreakdown(60000);
    expect(double.netSalary).toBeCloseTo(single.netSalary * 2, 2);
  });
});

describe('PayrollService.generate', () => {
  it('stores the computed breakdown against the employee and period', async () => {
    const { service, payrollRepo } = await build();
    const saved = await service.generate('emp-1', 11, 2026, 42000);

    expect(saved).toMatchObject({
      month: 11,
      year: 2026,
      basicSalary: 42000,
      allowances: 8400,
      deductions: 2100,
      tax: 4830,
      netSalary: 43470,
    });
    expect(payrollRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({ employee: { id: 'emp-1' } }),
    );
  });

  // Re-running a payroll batch is exactly when this happens, and it used to
  // escape as an unhandled 500.
  it('turns a duplicate-period unique violation into a 409, not a 500', async () => {
    const { service, payrollRepo } = await build();
    payrollRepo.save.mockRejectedValueOnce(
      Object.assign(
        new Error('duplicate key value violates unique constraint'),
        {
          code: '23505',
          detail: 'Key (employeeId, month, year) already exists.',
        },
      ),
    );

    // One call, both assertions — `mockRejectedValueOnce` only fires once, so a
    // second generate() would sail past the mock and succeed.
    const err = await service
      .generate('emp-1', 11, 2026, 42000)
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ConflictException);
    expect((err as ConflictException).message).toContain('11/2026');
  });

  // A connection failure must not be reported to HR as "that payslip already
  // exists" — they would stop retrying something that never saved.
  it('lets a non-unique-violation database error propagate unchanged', async () => {
    const { service, payrollRepo } = await build();
    const boom = Object.assign(new Error('connection terminated'), {
      code: '08006',
    });
    payrollRepo.save.mockRejectedValueOnce(boom);
    await expect(service.generate('emp-1', 11, 2026, 42000)).rejects.toBe(boom);
  });

  // decimal(10,2) overflow is otherwise a raw Postgres 500.
  it('rejects a salary whose net exceeds what the column can hold', async () => {
    const { service } = await build();
    await expect(
      service.generate('emp-1', 1, 2026, 99_000_000),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('accepts the largest salary that still fits', async () => {
    const { service } = await build();
    await expect(
      service.generate('emp-1', 1, 2026, 90_000_000),
    ).resolves.toMatchObject({
      basicSalary: 90_000_000,
    });
  });
});

describe('PayrollService.markAsPaid', () => {
  it('sets status and stamps the payment date', async () => {
    const rows = [
      { id: 'p1', status: PayrollStatus.PENDING, paymentDate: null },
    ];
    const { service } = await build(rows);

    const paid = await service.markAsPaid('p1');
    expect(paid.status).toBe(PayrollStatus.PAID);
    expect(paid.paymentDate).toBeInstanceOf(Date);
  });

  // Re-running a batch used to rewrite when the employee was actually paid —
  // the one field on a payslip you may later have to prove.
  it('does not move the payment date of an already-paid payslip', async () => {
    const paidOn = new Date('2026-01-31T00:00:00.000Z');
    const rows = [
      { id: 'p1', status: PayrollStatus.PAID, paymentDate: paidOn },
    ];
    const { service, payrollRepo } = await build(rows);

    const again = await service.markAsPaid('p1');
    expect(again.paymentDate).toBe(paidOn);
    expect(payrollRepo.save).not.toHaveBeenCalled();
  });

  it('throws NotFound for an unknown payslip', async () => {
    const { service } = await build();
    await expect(service.markAsPaid('nope')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });
});
