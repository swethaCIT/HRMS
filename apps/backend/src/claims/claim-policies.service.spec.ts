import { BadRequestException } from '@nestjs/common';
import { ClaimPoliciesService } from './claim-policies.service';
import {
  CtcImpact,
  FinancialTreatment,
  PayrollTreatment,
  SettlementType,
} from './entities/claim.enums';

function makePolicyRepo(existingActive: any[]) {
  const qb = {
    setLock: jest.fn(() => qb),
    where: jest.fn(() => qb),
    andWhere: jest.fn(() => qb),
    getMany: jest.fn(async () => existingActive),
  };
  return {
    createQueryBuilder: jest.fn(() => qb),
    create: jest.fn((d: any) => d),
    save: jest.fn(async (e: any) => ({ id: 'policy-new', ...e })),
  };
}

function makeManagerAndDataSource(repo: any) {
  const query = jest.fn().mockResolvedValue(undefined);
  const manager = { getRepository: () => repo, query };
  const dataSource = { transaction: jest.fn((cb: any) => cb(manager)) };
  return { manager, dataSource, query };
}

const basePolicyDto = () => ({
  categoryId: 'cat-1',
  effectiveFrom: '2026-01-01',
  effectiveTo: '2026-06-30',
  financialTreatment: FinancialTreatment.BUSINESS_EXPENSE,
  ctcImpact: CtcImpact.OUTSIDE_CTC,
  payrollTreatment: PayrollTreatment.REIMBURSEMENT,
  approvalWorkflowId: 'wf-1',
  settlementType: SettlementType.REIMBURSEMENT,
});

describe('ClaimPoliciesService.create — concurrency-safe overlap protection', () => {
  it('acquires a category-keyed advisory lock before checking for overlaps (closes the zero-rows race)', async () => {
    const repo = makePolicyRepo([]);
    const { dataSource, query } = makeManagerAndDataSource(repo);
    const resolution = { rangesOverlap: jest.fn().mockReturnValue(false) };
    const service = new ClaimPoliciesService(
      repo as any,
      dataSource as any,
      resolution as any,
    );

    await service.create(basePolicyDto(), 'admin-1');

    expect(query).toHaveBeenCalledWith(
      'SELECT pg_advisory_xact_lock(hashtext($1))',
      ['cat-1'],
    );
    // The lock must be acquired before the (row-lock-based) existing-policy read,
    // which is what actually closes the gap when zero rows exist to lock.
    const lockCallOrder = query.mock.invocationCallOrder[0];
    const readCallOrder = repo.createQueryBuilder.mock.invocationCallOrder[0];
    expect(lockCallOrder).toBeLessThan(readCallOrder);
  });

  it('rejects a new version overlapping an existing active version', async () => {
    const existing = [
      { version: 1, effectiveFrom: '2026-01-01', effectiveTo: '2026-06-30' },
    ];
    const repo = makePolicyRepo(existing);
    const { dataSource } = makeManagerAndDataSource(repo);
    const resolution = { rangesOverlap: jest.fn().mockReturnValue(true) };
    const service = new ClaimPoliciesService(
      repo as any,
      dataSource as any,
      resolution as any,
    );

    await expect(
      service.create(
        {
          ...basePolicyDto(),
          effectiveFrom: '2026-06-15',
          effectiveTo: '2026-12-31',
        } as any,
        'admin-1',
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(repo.save).not.toHaveBeenCalled();
  });

  it('accepts an adjacent, non-overlapping version and assigns the next version number', async () => {
    const existing = [
      { version: 1, effectiveFrom: '2026-01-01', effectiveTo: '2026-06-30' },
    ];
    const repo = makePolicyRepo(existing);
    const { dataSource } = makeManagerAndDataSource(repo);
    const resolution = { rangesOverlap: jest.fn().mockReturnValue(false) };
    const service = new ClaimPoliciesService(
      repo as any,
      dataSource as any,
      resolution as any,
    );

    const result = await service.create(
      {
        ...basePolicyDto(),
        effectiveFrom: '2026-07-01',
        effectiveTo: '2026-12-31',
      },
      'admin-1',
    );
    expect(result.version).toBe(2);
  });
});
