import { BadRequestException } from '@nestjs/common';
import { BenefitBalanceService } from './benefit-balance.service';
import { LimitResetBasis, LimitResetCycle } from './entities/claim.enums';

/**
 * Mocked-repo tests for the mutation methods below can prove the arithmetic
 * and the "check before write" ordering, and that a caller-supplied manager
 * is reused instead of opening a new transaction. They cannot prove that a
 * real Postgres `pessimistic_write` lock actually serializes two concurrent
 * transactions — that requires a live database, which this environment does
 * not have. `computePeriod` above and the arithmetic here are the part that
 * can be verified without one; the locking itself is exercised indirectly
 * via ClaimsService's tests (which assert the manager is passed through) and
 * should be confirmed with a real-database integration test before staging.
 */
function makeBalanceRepo(seed: Record<string, any> | null) {
  let row: Record<string, any> | null = seed ? { ...seed } : null;
  let pendingInsertValues: Record<string, any> | null = null;
  const qb = {
    insert: jest.fn(() => qb),
    values: jest.fn((v: Record<string, any>) => {
      pendingInsertValues = v;
      return qb;
    }),
    orIgnore: jest.fn(() => qb),
    execute: jest.fn(async () => {
      if (!row) row = { id: 'balance-new', ...pendingInsertValues };
      return {};
    }),
  };
  return {
    createQueryBuilder: jest.fn(() => qb),
    findOne: jest.fn(async () => row),
    save: jest.fn(async (e: Record<string, any>) => {
      row = e;
      return e;
    }),
    _row: () => row,
  };
}

function makeManagerAndDataSource(repo: any) {
  const manager = { getRepository: () => repo };
  const dataSource = { transaction: jest.fn((cb: any) => cb(manager)) };
  return { manager, dataSource };
}

describe('BenefitBalanceService.computePeriod', () => {
  const service = new BenefitBalanceService({} as any);

  it("MONTHLY: returns the first and last day of the expense date's month", () => {
    const { start, end } = service.computePeriod(
      {
        limitResetCycle: LimitResetCycle.MONTHLY,
        limitResetBasis: LimitResetBasis.CALENDAR_YEAR,
      },
      new Date('2026-02-14'),
    );
    expect(start.toISOString().slice(0, 10)).toBe('2026-02-01');
    expect(end.toISOString().slice(0, 10)).toBe('2026-02-28');
  });

  it('QUARTERLY: places a September date in Q3 (Jul 1 - Sep 30)', () => {
    const { start, end } = service.computePeriod(
      {
        limitResetCycle: LimitResetCycle.QUARTERLY,
        limitResetBasis: LimitResetBasis.CALENDAR_YEAR,
      },
      new Date('2026-09-10'),
    );
    expect(start.toISOString().slice(0, 10)).toBe('2026-07-01');
    expect(end.toISOString().slice(0, 10)).toBe('2026-09-30');
  });

  it('ANNUAL + CALENDAR_YEAR: Jan 1 - Dec 31 of the expense year', () => {
    const { start, end } = service.computePeriod(
      {
        limitResetCycle: LimitResetCycle.ANNUAL,
        limitResetBasis: LimitResetBasis.CALENDAR_YEAR,
      },
      new Date('2026-05-01'),
    );
    expect(start.toISOString().slice(0, 10)).toBe('2026-01-01');
    expect(end.toISOString().slice(0, 10)).toBe('2026-12-31');
  });

  // Indian payroll default: fiscal year runs April 1 -> March 31, not Jan-Dec.
  it('ANNUAL + FISCAL_YEAR: an expense in Feb 2026 falls in FY starting Apr 1 2025', () => {
    const { start, end } = service.computePeriod(
      {
        limitResetCycle: LimitResetCycle.ANNUAL,
        limitResetBasis: LimitResetBasis.FISCAL_YEAR,
      },
      new Date('2026-02-14'),
    );
    expect(start.toISOString().slice(0, 10)).toBe('2025-04-01');
    expect(end.toISOString().slice(0, 10)).toBe('2026-03-31');
  });

  it('ANNUAL + FISCAL_YEAR: an expense in April itself starts a new fiscal year', () => {
    const { start, end } = service.computePeriod(
      {
        limitResetCycle: LimitResetCycle.ANNUAL,
        limitResetBasis: LimitResetBasis.FISCAL_YEAR,
      },
      new Date('2026-04-01'),
    );
    expect(start.toISOString().slice(0, 10)).toBe('2026-04-01');
    expect(end.toISOString().slice(0, 10)).toBe('2027-03-31');
  });

  it('ANNUAL + JOIN_ANNIVERSARY: window runs from the last anniversary to the day before the next', () => {
    const { start, end } = service.computePeriod(
      {
        limitResetCycle: LimitResetCycle.ANNUAL,
        limitResetBasis: LimitResetBasis.JOIN_ANNIVERSARY,
      },
      new Date('2026-08-01'),
      new Date('2022-09-15'),
    );
    // Anniversary (Sep 15) hasn't happened yet in 2026 as of Aug 1, so the
    // window is the one that opened on the 2025 anniversary.
    expect(start.toISOString().slice(0, 10)).toBe('2025-09-15');
    expect(end.toISOString().slice(0, 10)).toBe('2026-09-14');
  });

  it('ANNUAL + JOIN_ANNIVERSARY without a known join date falls back to CALENDAR_YEAR rather than blocking the claim', () => {
    const { start, end } = service.computePeriod(
      {
        limitResetCycle: LimitResetCycle.ANNUAL,
        limitResetBasis: LimitResetBasis.JOIN_ANNIVERSARY,
      },
      new Date('2026-08-01'),
      null,
    );
    expect(start.toISOString().slice(0, 10)).toBe('2026-01-01');
    expect(end.toISOString().slice(0, 10)).toBe('2026-12-31');
  });
});

describe('BenefitBalanceService.reserve', () => {
  const policy = {
    id: 'policy-1',
    version: 1,
    amountLimit: '24000.00',
    limitResetCycle: undefined,
    limitResetBasis: undefined,
  } as any;
  const params = (amount: number) => ({
    employeeId: 'emp-1',
    categoryId: 'cat-1',
    policy,
    expenseDate: new Date('2026-08-24'),
    amount,
  });

  it('increases reservedAmount when the amount is within the available balance', async () => {
    const repo = makeBalanceRepo({
      id: 'b1',
      limitAmount: '24000.00',
      consumedAmount: '6000.00',
      reservedAmount: '0.00',
    });
    const { dataSource } = makeManagerAndDataSource(repo);
    const service = new BenefitBalanceService(dataSource as any);

    const result = await service.reserve(params(2000));
    expect(result.reservedAmount).toBe('2000.00');
  });

  it('throws and does not mutate the row when the amount exceeds available balance', async () => {
    const repo = makeBalanceRepo({
      id: 'b1',
      limitAmount: '24000.00',
      consumedAmount: '6000.00',
      reservedAmount: '17000.00',
    });
    // Available = 24000 - 6000 - 17000 = 1000; requesting 2000 must fail.
    const { dataSource } = makeManagerAndDataSource(repo);
    const service = new BenefitBalanceService(dataSource as any);

    await expect(service.reserve(params(2000))).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(repo.save).not.toHaveBeenCalled();
  });

  it('uses the caller-supplied manager instead of opening a new transaction', async () => {
    const repo = makeBalanceRepo({
      id: 'b1',
      limitAmount: '24000.00',
      consumedAmount: '0',
      reservedAmount: '0',
    });
    const { manager, dataSource } = makeManagerAndDataSource(repo);
    const service = new BenefitBalanceService(dataSource as any);

    await service.reserve(params(100), manager as any);
    expect(dataSource.transaction).not.toHaveBeenCalled();
  });

  it('opens its own transaction when no manager is supplied', async () => {
    const repo = makeBalanceRepo({
      id: 'b1',
      limitAmount: '24000.00',
      consumedAmount: '0',
      reservedAmount: '0',
    });
    const { dataSource } = makeManagerAndDataSource(repo);
    const service = new BenefitBalanceService(dataSource as any);

    await service.reserve(params(100));
    expect(dataSource.transaction).toHaveBeenCalledTimes(1);
  });
});

describe('BenefitBalanceService.release', () => {
  it('reduces reservedAmount by the given amount', async () => {
    const repo = makeBalanceRepo({
      id: 'b1',
      limitAmount: '24000.00',
      consumedAmount: '0',
      reservedAmount: '2000.00',
    });
    const { dataSource } = makeManagerAndDataSource(repo);
    const service = new BenefitBalanceService(dataSource as any);

    await service.release('b1', 2000);
    expect(repo._row()?.reservedAmount).toBe('0.00');
  });

  it('floors at zero rather than going negative', async () => {
    const repo = makeBalanceRepo({
      id: 'b1',
      limitAmount: '24000.00',
      consumedAmount: '0',
      reservedAmount: '500.00',
    });
    const { dataSource } = makeManagerAndDataSource(repo);
    const service = new BenefitBalanceService(dataSource as any);

    await service.release('b1', 2000);
    expect(repo._row()?.reservedAmount).toBe('0.00');
  });

  it('a non-positive amount is a no-op', async () => {
    const repo = makeBalanceRepo({
      id: 'b1',
      limitAmount: '24000.00',
      consumedAmount: '0',
      reservedAmount: '500.00',
    });
    const { dataSource } = makeManagerAndDataSource(repo);
    const service = new BenefitBalanceService(dataSource as any);

    await service.release('b1', 0);
    expect(repo.findOne).not.toHaveBeenCalled();
  });
});

describe('BenefitBalanceService.approveConsume', () => {
  // The spec's worked example: ₹2,000 claimed and reserved, ₹1,500 approved,
  // ₹500 rejected -> consumed += 1,500, the full ₹2,000 reservation releases
  // (leaving the ₹500 difference available again, not still held).
  it('releases the full reservation and consumes only the approved amount', async () => {
    const repo = makeBalanceRepo({
      id: 'b1',
      limitAmount: '24000.00',
      consumedAmount: '6000.00',
      reservedAmount: '2000.00',
    });
    const { dataSource } = makeManagerAndDataSource(repo);
    const service = new BenefitBalanceService(dataSource as any);

    await service.approveConsume('b1', 2000, 1500);
    const row = repo._row()!;
    expect(row.reservedAmount).toBe('0.00');
    expect(row.consumedAmount).toBe('7500.00');
    const available =
      Number(row.limitAmount) -
      Number(row.consumedAmount) -
      Number(row.reservedAmount);
    expect(available).toBe(16500); // 24000 - 7500, the ₹500 difference is back in the pool
  });
});

describe('BenefitBalanceService.adjustReservation', () => {
  it('allows a decrease and returns the difference to available', async () => {
    const repo = makeBalanceRepo({
      id: 'b1',
      limitAmount: '24000.00',
      consumedAmount: '6000.00',
      reservedAmount: '2000.00',
    });
    const { dataSource } = makeManagerAndDataSource(repo);
    const service = new BenefitBalanceService(dataSource as any);

    await service.adjustReservation('b1', 2000, 1000);
    expect(repo._row()?.reservedAmount).toBe('1000.00');
  });

  it('allows an increase when enough balance is available', async () => {
    const repo = makeBalanceRepo({
      id: 'b1',
      limitAmount: '24000.00',
      consumedAmount: '6000.00',
      reservedAmount: '2000.00',
    });
    // Available excluding this claim's own 2000 hold = 24000-6000-0 = 18000.
    const { dataSource } = makeManagerAndDataSource(repo);
    const service = new BenefitBalanceService(dataSource as any);

    await service.adjustReservation('b1', 2000, 10000);
    expect(repo._row()?.reservedAmount).toBe('10000.00');
  });

  it('blocks an increase beyond the available balance and leaves the row unchanged', async () => {
    const repo = makeBalanceRepo({
      id: 'b1',
      limitAmount: '24000.00',
      consumedAmount: '6000.00',
      reservedAmount: '2000.00',
    });
    // Available excluding this claim's own hold = 18000; requesting 20000 must fail.
    const { dataSource } = makeManagerAndDataSource(repo);
    const service = new BenefitBalanceService(dataSource as any);

    await expect(
      service.adjustReservation('b1', 2000, 20000),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(repo._row()?.reservedAmount).toBe('2000.00');
  });
});
