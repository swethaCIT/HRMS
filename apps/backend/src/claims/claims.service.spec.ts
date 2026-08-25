import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import { ClaimsService } from './claims.service';
import { Claim } from './entities/claim.entity';
import { ClaimApproval } from './entities/claim-approval.entity';
import { ClaimPolicy } from './entities/claim-policy.entity';
import { ClaimReceipt } from './entities/claim-receipt.entity';
import { Settlement } from './entities/settlement.entity';
import { Employee } from '../employees/entities/employee.entity';
import {
  ApproverType,
  ClaimStatus,
  FinancialTreatment,
  SettlementType,
} from './entities/claim.enums';
import { UserRole } from '../users/entities/user.entity';

/** Minimal stand-in for a repository — each method is a jest.fn the test configures directly, matching the existing payroll.spec.ts convention rather than a generic TypeORM-where interpreter. */
/**
 * A deliberately partial Repository double.
 *
 * Returns `any` because it is passed straight into constructors that ask for a
 * full `Repository<T>`: without it, `tsc --noEmit` fails on the 30-odd members
 * this stub does not implement, even though every call the code under test
 * makes is present. Widening here is honest about what the double is; adding 30
 * unused members would not be. (The CI typecheck gate added in d4f53d1 makes
 * this a build failure, not just editor noise.)
 */
function stubRepo(overrides: Record<string, any> = {}): any {
  return {
    findOne: jest.fn().mockResolvedValue(null),
    find: jest.fn().mockResolvedValue([]),
    count: jest.fn().mockResolvedValue(0),
    create: jest.fn((data: any) => ({ ...data })),
    save: jest.fn(async (e: any) => e),
    createQueryBuilder: jest.fn(),
    ...overrides,
  };
}

function makeManager(repos: {
  claim?: any;
  approval?: any;
  policy?: any;
  employee?: any;
  settlement?: any;
  receipt?: any;
}) {
  const map = new Map<any, any>([
    [Claim, repos.claim ?? stubRepo()],
    [ClaimApproval, repos.approval ?? stubRepo()],
    [ClaimPolicy, repos.policy ?? stubRepo()],
    [Employee, repos.employee ?? stubRepo()],
    [Settlement, repos.settlement ?? stubRepo()],
    [ClaimReceipt, repos.receipt ?? stubRepo()],
  ]);
  return { getRepository: (entity: any) => map.get(entity), query: jest.fn() };
}

function makeService(opts: {
  claimRepo?: any;
  employeeRepo?: any;
  settlementRepo?: any;
  managerRepos?: Parameters<typeof makeManager>[0];
  approvalRouting?: any;
  benefitBalance?: any;
  policyResolution?: any;
  access?: any;
}) {
  const manager = makeManager(opts.managerRepos ?? {});
  const dataSource = { transaction: jest.fn((cb: any) => cb(manager)) };
  const notifications = {
    createForUser: jest.fn(),
    sendToDevice: jest.fn(),
    sendToMultiple: jest.fn(),
  };
  const mail = { send: jest.fn() };
  const storage = {
    uploadFile: jest.fn(),
    getSignedUrls: jest.fn().mockResolvedValue(new Map()),
  };
  const audit = { record: jest.fn(), diff: jest.fn().mockReturnValue([]) };
  const access = opts.access ?? {
    employeeIdOf: jest.fn().mockResolvedValue(null),
    has: jest.fn().mockReturnValue(false),
  };

  const service = new ClaimsService(
    opts.claimRepo ?? stubRepo(),
    stubRepo(), // receiptRepo
    stubRepo(), // approvalRepo (constructor-level, unused by decide/submit/resubmit/cancel — they use manager-scoped)
    opts.settlementRepo ?? stubRepo(),
    stubRepo(), // policyRepo
    opts.employeeRepo ?? stubRepo(),
    dataSource as any,
    opts.policyResolution ?? { resolve: jest.fn() },
    opts.benefitBalance ?? {
      reserve: jest.fn(),
      release: jest.fn(),
      approveConsume: jest.fn(),
      adjustReservation: jest.fn(),
    },
    opts.approvalRouting ?? {
      resolve: jest.fn().mockResolvedValue({
        approverId: 'next-approver',
        isAdminEscalation: false,
      }),
    },
    notifications as any,
    mail as any,
    storage as any,
    audit as any,
    access,
  );
  return { service, manager, notifications, mail, audit, dataSource };
}

const MANAGER_TO_FINANCE_STEPS = [
  {
    order: 1,
    approverType: ApproverType.REPORTING_MANAGER,
    reviewStatus: ClaimStatus.MANAGER_REVIEW,
    approvedStatus: ClaimStatus.MANAGER_APPROVED,
  },
  {
    order: 2,
    approverType: ApproverType.FINANCE,
    role: UserRole.FINANCE,
    reviewStatus: ClaimStatus.FINANCE_REVIEW,
  },
];

function baseClaim(overrides: Partial<Claim> = {}): Claim {
  return {
    id: 'claim-1',
    employeeId: 'emp-1',
    categoryId: 'cat-1',
    // Null by default: these fixtures assert the ROLE-POOL routing that applies
    // when a claim is not booked to a project. The project-routing cases set it
    // explicitly (see project-finance-team.service.spec.ts).
    projectId: null,
    policyId: 'policy-1',
    policyVersion: 1,
    claimedAmount: '9000.00',
    approvedAmount: null,
    rejectedAmount: null,
    currency: 'INR',
    baseCurrency: 'INR',
    baseAmount: '9000.00',
    fxRate: '1',
    fxRateDate: new Date('2026-08-24'),
    expenseDate: new Date('2026-08-24'),
    businessPurpose: 'Client meeting',
    notes: null,
    fields: null,
    financialTreatmentSnapshot: FinancialTreatment.BUSINESS_EXPENSE,
    ctcImpactSnapshot: null,
    payrollTreatmentSnapshot: null,
    policySnapshot: null,
    status: ClaimStatus.MANAGER_REVIEW,
    currentStepOrder: 1,
    benefitBalanceId: null,
    reservedAmount: null,
    revisionReason: null,
    adjustmentReason: null,
    cancelledBy: null,
    cancelReason: null,
    submittedAt: new Date(),
    approvedAt: null,
    settledAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

function basePolicy(overrides: Partial<ClaimPolicy> = {}): ClaimPolicy {
  return {
    id: 'policy-1',
    categoryId: 'cat-1',
    version: 1,
    approvalWorkflow: { steps: MANAGER_TO_FINANCE_STEPS },
    settlementType: SettlementType.REIMBURSEMENT,
    amountLimit: '50000.00',
    receiptRequired: false,
    requiredFields: [],
    duplicateRules: null,
    frequencyLimit: null,
    ...overrides,
  } as unknown as ClaimPolicy;
}

function pendingApprovalRow(
  overrides: Partial<ClaimApproval> = {},
): ClaimApproval {
  return {
    id: 'approval-1',
    claimId: 'claim-1',
    workflowStep: 1,
    approverType: ApproverType.REPORTING_MANAGER,
    approverId: 'manager-user-1',
    action: null,
    comments: null,
    approvedAmount: null,
    isAdminEscalation: false,
    actionAt: null,
    createdAt: new Date(),
    ...overrides,
  };
}

describe('ClaimsService.decide — self-approval', () => {
  // The core CRITICAL fix: an Admin (or any role) must never be able to
  // decide their own claim, independent of the ADMIN role bypass that exists
  // for the "not the assigned approver" check.
  it.each([UserRole.ADMIN, UserRole.MANAGER, UserRole.FINANCE, UserRole.HR])(
    'rejects a %s who is also the claimant, before any role-based bypass',
    async (role) => {
      const claim = baseClaim();
      const claimRepo = stubRepo({
        findOne: jest.fn().mockResolvedValue(claim),
      });
      const employeeRepo = stubRepo({
        findOne: jest
          .fn()
          .mockResolvedValue({ id: 'emp-1', user: { id: 'actor-user-1' } }),
      });
      const { service } = makeService({
        managerRepos: { claim: claimRepo, employee: employeeRepo },
      });

      await expect(
        service.decide(
          'claim-1',
          { id: 'actor-user-1', role },
          { action: 'APPROVE' as any },
        ),
      ).rejects.toBeInstanceOf(ForbiddenException);
    },
  );

  it("allows an Admin to decide another employee's claim when Admin is the assigned/escalated approver", async () => {
    const claim = baseClaim({
      currentStepOrder: 2,
      status: ClaimStatus.FINANCE_REVIEW,
    });
    const claimRepo = stubRepo({ findOne: jest.fn().mockResolvedValue(claim) });
    const employeeRepo = stubRepo({
      findOne: jest
        .fn()
        .mockResolvedValue({ id: 'emp-1', user: { id: 'someone-else' } }),
    });
    const approvalRow = pendingApprovalRow({
      workflowStep: 2,
      approverId: 'admin-user-1',
      approverType: ApproverType.FINANCE,
    });
    const approvalRepo = stubRepo({
      findOne: jest.fn().mockResolvedValue(approvalRow),
    });
    const policyRepo = stubRepo({
      findOne: jest.fn().mockResolvedValue(basePolicy()),
    });

    const { service } = makeService({
      managerRepos: {
        claim: claimRepo,
        employee: employeeRepo,
        approval: approvalRepo,
        policy: policyRepo,
      },
    });

    const result = await service.decide(
      'claim-1',
      { id: 'admin-user-1', role: UserRole.ADMIN },
      {
        action: 'APPROVE' as any,
      },
    );
    // Final step: approval immediately advances into settlement.
    expect(result.status).toBe(ClaimStatus.PAYMENT_PENDING);
    expect(result.approvedAmount).toBe('9000.00');
  });
});

describe('ClaimsService.decide — intermediate step status (regression for the MANAGER_APPROVED bug)', () => {
  it("sets claim.status to the NEXT step's reviewStatus (FINANCE_REVIEW), not the completed step's approvedStatus (MANAGER_APPROVED)", async () => {
    const claim = baseClaim({
      status: ClaimStatus.MANAGER_REVIEW,
      currentStepOrder: 1,
    });
    const claimRepo = stubRepo({ findOne: jest.fn().mockResolvedValue(claim) });
    const employeeRepo = stubRepo({
      findOne: jest
        .fn()
        .mockResolvedValue({ id: 'emp-1', user: { id: 'claimant-user' } }),
    });
    const approvalRow = pendingApprovalRow({ approverId: 'manager-user-1' });
    const approvalRepo = stubRepo({
      findOne: jest.fn().mockResolvedValue(approvalRow),
    });
    const policyRepo = stubRepo({
      findOne: jest.fn().mockResolvedValue(basePolicy()),
    });
    const approvalRouting = {
      resolve: jest.fn().mockResolvedValue({
        approverId: 'finance-user-1',
        isAdminEscalation: false,
      }),
    };

    const { service } = makeService({
      managerRepos: {
        claim: claimRepo,
        employee: employeeRepo,
        approval: approvalRepo,
        policy: policyRepo,
      },
      approvalRouting,
    });

    const result = await service.decide(
      'claim-1',
      { id: 'manager-user-1', role: UserRole.MANAGER },
      {
        action: 'APPROVE' as any,
      },
    );

    expect(result.status).toBe(ClaimStatus.FINANCE_REVIEW);
    expect(result.status).not.toBe(ClaimStatus.MANAGER_APPROVED);
    expect(result.currentStepOrder).toBe(2);
    // A new pending ClaimApproval row for step 2 must have been created.
    expect(approvalRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({
        workflowStep: 2,
        approverId: 'finance-user-1',
      }),
    );
  });

  it('the final step sets APPROVED and moves the claim into settlement (PAYMENT_PENDING for reimbursement)', async () => {
    const claim = baseClaim({
      status: ClaimStatus.FINANCE_REVIEW,
      currentStepOrder: 2,
    });
    const claimRepo = stubRepo({ findOne: jest.fn().mockResolvedValue(claim) });
    const employeeRepo = stubRepo({
      findOne: jest
        .fn()
        .mockResolvedValue({ id: 'emp-1', user: { id: 'claimant-user' } }),
    });
    const approvalRow = pendingApprovalRow({
      workflowStep: 2,
      approverId: 'finance-user-1',
      approverType: ApproverType.FINANCE,
    });
    const approvalRepo = stubRepo({
      findOne: jest.fn().mockResolvedValue(approvalRow),
    });
    const settlementRepo = stubRepo();
    const policyRepo = stubRepo({
      findOne: jest
        .fn()
        .mockResolvedValue(
          basePolicy({ settlementType: SettlementType.REIMBURSEMENT }),
        ),
    });

    const { service } = makeService({
      managerRepos: {
        claim: claimRepo,
        employee: employeeRepo,
        approval: approvalRepo,
        policy: policyRepo,
        settlement: settlementRepo,
      },
    });

    const result = await service.decide(
      'claim-1',
      { id: 'finance-user-1', role: UserRole.FINANCE },
      {
        action: 'APPROVE' as any,
      },
    );

    expect(result.status).toBe(ClaimStatus.PAYMENT_PENDING);
    expect(result.approvedAmount).toBe('9000.00');
    expect(settlementRepo.save).toHaveBeenCalled();
  });
});

describe('ClaimsService.decide — partial approval arithmetic', () => {
  it('₹9,000 claim partially approved at ₹8,500 → rejected ₹500, settlement ₹8,500', async () => {
    const claim = baseClaim({
      status: ClaimStatus.FINANCE_REVIEW,
      currentStepOrder: 2,
      claimedAmount: '9000.00',
    });
    const claimRepo = stubRepo({ findOne: jest.fn().mockResolvedValue(claim) });
    const employeeRepo = stubRepo({
      findOne: jest
        .fn()
        .mockResolvedValue({ id: 'emp-1', user: { id: 'claimant-user' } }),
    });
    const approvalRow = pendingApprovalRow({
      workflowStep: 2,
      approverId: 'finance-user-1',
      approverType: ApproverType.FINANCE,
    });
    const approvalRepo = stubRepo({
      findOne: jest.fn().mockResolvedValue(approvalRow),
    });
    const settlementRepo = stubRepo();
    const policyRepo = stubRepo({
      findOne: jest.fn().mockResolvedValue(basePolicy()),
    });

    const { service } = makeService({
      managerRepos: {
        claim: claimRepo,
        employee: employeeRepo,
        approval: approvalRepo,
        policy: policyRepo,
        settlement: settlementRepo,
      },
    });

    const result = await service.decide(
      'claim-1',
      { id: 'finance-user-1', role: UserRole.FINANCE },
      {
        action: 'PARTIALLY_APPROVE' as any,
        approvedAmount: 8500,
        reason: 'Meal spend exceeded per-diem',
      },
    );

    // Final step: partial approval immediately advances into settlement, and
    // claimedAmount/approvedAmount/rejectedAmount/settlement.amount must all
    // agree: 9000 claimed, 8500 approved, 500 rejected, 8500 settled.
    expect(result.status).toBe(ClaimStatus.PAYMENT_PENDING);
    expect(result.claimedAmount).toBe('9000.00');
    expect(result.approvedAmount).toBe('8500.00');
    expect(result.rejectedAmount).toBe('500.00');
    expect(settlementRepo.save).toHaveBeenCalledWith(
      expect.objectContaining({ amount: '8500.00' }),
    );
  });

  it('rejects a partial-approval amount >= the claimed amount', async () => {
    const claim = baseClaim({
      status: ClaimStatus.FINANCE_REVIEW,
      currentStepOrder: 2,
      claimedAmount: '9000.00',
    });
    const claimRepo = stubRepo({ findOne: jest.fn().mockResolvedValue(claim) });
    const employeeRepo = stubRepo({
      findOne: jest
        .fn()
        .mockResolvedValue({ id: 'emp-1', user: { id: 'claimant-user' } }),
    });
    const approvalRow = pendingApprovalRow({
      workflowStep: 2,
      approverId: 'finance-user-1',
    });
    const approvalRepo = stubRepo({
      findOne: jest.fn().mockResolvedValue(approvalRow),
    });
    const policyRepo = stubRepo({
      findOne: jest.fn().mockResolvedValue(basePolicy()),
    });

    const { service } = makeService({
      managerRepos: {
        claim: claimRepo,
        employee: employeeRepo,
        approval: approvalRepo,
        policy: policyRepo,
      },
    });

    await expect(
      service.decide(
        'claim-1',
        { id: 'finance-user-1', role: UserRole.FINANCE },
        {
          action: 'PARTIALLY_APPROVE' as any,
          approvedAmount: 9000,
          reason: 'x',
        },
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});

describe('ClaimsService.decide — RBAC and concurrency defense', () => {
  it('rejects a caller who is neither the assigned approver nor Admin', async () => {
    const claim = baseClaim();
    const claimRepo = stubRepo({ findOne: jest.fn().mockResolvedValue(claim) });
    const employeeRepo = stubRepo({
      findOne: jest
        .fn()
        .mockResolvedValue({ id: 'emp-1', user: { id: 'claimant-user' } }),
    });
    const approvalRow = pendingApprovalRow({ approverId: 'manager-user-1' });
    const approvalRepo = stubRepo({
      findOne: jest.fn().mockResolvedValue(approvalRow),
    });

    const { service } = makeService({
      managerRepos: {
        claim: claimRepo,
        employee: employeeRepo,
        approval: approvalRepo,
      },
    });

    await expect(
      service.decide(
        'claim-1',
        { id: 'some-other-manager', role: UserRole.MANAGER },
        { action: 'APPROVE' as any },
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  // Simulates the second half of a race: by the time this call's lock is
  // acquired, the step has already been decided (action is no longer null),
  // so the locked re-read finds nothing pending — exactly what a real
  // pessimistic_write lock guarantees happens on the loser of a concurrent
  // pair once the winner has committed.
  it('fails cleanly (ConflictException) when the pending approval row is already decided', async () => {
    const claim = baseClaim();
    const claimRepo = stubRepo({ findOne: jest.fn().mockResolvedValue(claim) });
    const employeeRepo = stubRepo({
      findOne: jest
        .fn()
        .mockResolvedValue({ id: 'emp-1', user: { id: 'claimant-user' } }),
    });
    // No row with action: IsNull() remains — the real query would return null here.
    const approvalRepo = stubRepo({
      findOne: jest.fn().mockResolvedValue(null),
    });

    const { service } = makeService({
      managerRepos: {
        claim: claimRepo,
        employee: employeeRepo,
        approval: approvalRepo,
      },
    });

    await expect(
      service.decide(
        'claim-1',
        { id: 'manager-user-1', role: UserRole.MANAGER },
        { action: 'APPROVE' as any },
      ),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('rejects a decision on a claim that is not currently in flight (e.g. already REJECTED)', async () => {
    const claim = baseClaim({ status: ClaimStatus.REJECTED });
    const claimRepo = stubRepo({ findOne: jest.fn().mockResolvedValue(claim) });
    const employeeRepo = stubRepo({
      findOne: jest
        .fn()
        .mockResolvedValue({ id: 'emp-1', user: { id: 'claimant-user' } }),
    });

    const { service } = makeService({
      managerRepos: { claim: claimRepo, employee: employeeRepo },
    });

    await expect(
      service.decide(
        'claim-1',
        { id: 'manager-user-1', role: UserRole.MANAGER },
        { action: 'APPROVE' as any },
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});

describe('ClaimsService.decide — benefit balance lifecycle', () => {
  it('reject releases the full reservation', async () => {
    const claim = baseClaim({
      financialTreatmentSnapshot: FinancialTreatment.COMPENSATION_BENEFIT,
      benefitBalanceId: 'balance-1',
      reservedAmount: '2000.00',
      claimedAmount: '2000.00',
    });
    const claimRepo = stubRepo({ findOne: jest.fn().mockResolvedValue(claim) });
    const employeeRepo = stubRepo({
      findOne: jest
        .fn()
        .mockResolvedValue({ id: 'emp-1', user: { id: 'claimant-user' } }),
    });
    const approvalRow = pendingApprovalRow({
      approverId: 'hr-user-1',
      approverType: ApproverType.HR,
    });
    const approvalRepo = stubRepo({
      findOne: jest.fn().mockResolvedValue(approvalRow),
    });
    const policyRepo = stubRepo({
      findOne: jest.fn().mockResolvedValue(basePolicy()),
    });
    const benefitBalance = {
      reserve: jest.fn(),
      release: jest.fn(),
      approveConsume: jest.fn(),
      adjustReservation: jest.fn(),
    };

    const { service, manager } = makeService({
      managerRepos: {
        claim: claimRepo,
        employee: employeeRepo,
        approval: approvalRepo,
        policy: policyRepo,
      },
      benefitBalance,
    });

    const result = await service.decide(
      'claim-1',
      { id: 'hr-user-1', role: UserRole.HR },
      {
        action: 'REJECT' as any,
        reason: 'Not a valid benefit claim',
      },
    );

    expect(result.status).toBe(ClaimStatus.REJECTED);
    expect(result.reservedAmount).toBe('0.00');
    expect(benefitBalance.release).toHaveBeenCalledWith(
      'balance-1',
      2000,
      manager,
    );
  });

  it('final approval releases the reservation and consumes only the approved amount', async () => {
    const claim = baseClaim({
      status: ClaimStatus.HR_REVIEW,
      currentStepOrder: 2,
      financialTreatmentSnapshot: FinancialTreatment.COMPENSATION_BENEFIT,
      benefitBalanceId: 'balance-1',
      reservedAmount: '2000.00',
      claimedAmount: '2000.00',
    });
    const claimRepo = stubRepo({ findOne: jest.fn().mockResolvedValue(claim) });
    const employeeRepo = stubRepo({
      findOne: jest
        .fn()
        .mockResolvedValue({ id: 'emp-1', user: { id: 'claimant-user' } }),
    });
    const approvalRow = pendingApprovalRow({
      workflowStep: 2,
      approverId: 'hr-user-1',
      approverType: ApproverType.HR,
    });
    const approvalRepo = stubRepo({
      findOne: jest.fn().mockResolvedValue(approvalRow),
    });
    const policyRepo = stubRepo({
      findOne: jest.fn().mockResolvedValue(
        basePolicy({
          settlementType: SettlementType.PAYROLL_SETTLEMENT,
          approvalWorkflow: { steps: [MANAGER_TO_FINANCE_STEPS[1]] } as any,
        }),
      ),
    });
    const benefitBalance = {
      reserve: jest.fn(),
      release: jest.fn(),
      approveConsume: jest.fn(),
      adjustReservation: jest.fn(),
    };

    const { service, manager } = makeService({
      managerRepos: {
        claim: claimRepo,
        employee: employeeRepo,
        approval: approvalRepo,
        policy: policyRepo,
        settlement: stubRepo(),
      },
      benefitBalance,
    });

    const result = await service.decide(
      'claim-1',
      { id: 'hr-user-1', role: UserRole.HR },
      { action: 'APPROVE' as any },
    );

    expect(result.status).toBe(ClaimStatus.PAYROLL_PENDING);
    expect(benefitBalance.approveConsume).toHaveBeenCalledWith(
      'balance-1',
      2000,
      2000,
      manager,
    );
  });
});

describe('ClaimsService.create — currency validation', () => {
  it('rejects a non-INR currency without creating a row', async () => {
    const claimRepo = stubRepo();
    const { service } = makeService({ claimRepo });

    await expect(
      service.create(
        {
          categoryId: 'cat-1',
          claimedAmount: 100,
          expenseDate: '2026-08-24',
          currency: 'USD',
        } as any,
        'emp-1',
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(claimRepo.save).not.toHaveBeenCalled();
  });

  it('accepts INR (default) and creates the draft', async () => {
    const claimRepo = stubRepo();
    const { service } = makeService({ claimRepo });

    const result = await service.create(
      {
        categoryId: 'cat-1',
        claimedAmount: 100,
        expenseDate: '2026-08-24',
      },
      'emp-1',
    );
    expect(result.currency).toBe('INR');
    expect(claimRepo.save).toHaveBeenCalled();
  });
});

describe('ClaimsService cancellation rules', () => {
  it('withdraw() blocks once an approver has already acted (REVISION_REQUIRED)', async () => {
    const claim = baseClaim({ status: ClaimStatus.REVISION_REQUIRED });
    const claimRepo = stubRepo({ findOne: jest.fn().mockResolvedValue(claim) });
    const { service } = makeService({ managerRepos: { claim: claimRepo } });

    await expect(service.withdraw('claim-1', 'emp-1')).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('withdraw() succeeds before any approver action (SUBMITTED)', async () => {
    const claim = baseClaim({ status: ClaimStatus.SUBMITTED });
    const claimRepo = stubRepo({ findOne: jest.fn().mockResolvedValue(claim) });
    const { service } = makeService({ managerRepos: { claim: claimRepo } });

    const result = await service.withdraw('claim-1', 'emp-1');
    expect(result.status).toBe(ClaimStatus.CANCELLED);
  });

  // The V1-safe rule: admin cancellation is blocked once the approved amount
  // could already have been consumed (APPROVED/PARTIALLY_APPROVED onward) or
  // settlement has started.
  it.each([
    ClaimStatus.APPROVED,
    ClaimStatus.PARTIALLY_APPROVED,
    ClaimStatus.PAYMENT_PENDING,
    ClaimStatus.PAYMENT_PROCESSING,
    ClaimStatus.REIMBURSED,
    ClaimStatus.PAYROLL_PENDING,
    ClaimStatus.PAYROLL_PROCESSING,
    ClaimStatus.SETTLED,
  ])('adminCancel() rejects a claim already at %s', async (status) => {
    const claim = baseClaim({ status });
    const claimRepo = stubRepo({ findOne: jest.fn().mockResolvedValue(claim) });
    const { service } = makeService({ managerRepos: { claim: claimRepo } });

    await expect(
      service.adminCancel('claim-1', 'admin-1', 'test'),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('adminCancel() allows cancelling a claim still awaiting a decision (looser than withdraw)', async () => {
    const claim = baseClaim({ status: ClaimStatus.REVISION_REQUIRED });
    const claimRepo = stubRepo({ findOne: jest.fn().mockResolvedValue(claim) });
    const { service } = makeService({ managerRepos: { claim: claimRepo } });

    const result = await service.adminCancel(
      'claim-1',
      'admin-1',
      'Duplicate submission',
    );
    expect(result.status).toBe(ClaimStatus.CANCELLED);
  });

  it('cancellation releases an unconsumed benefit reservation', async () => {
    const claim = baseClaim({
      status: ClaimStatus.SUBMITTED,
      benefitBalanceId: 'balance-1',
      reservedAmount: '2000.00',
    });
    const claimRepo = stubRepo({ findOne: jest.fn().mockResolvedValue(claim) });
    const benefitBalance = {
      reserve: jest.fn(),
      release: jest.fn(),
      approveConsume: jest.fn(),
      adjustReservation: jest.fn(),
    };
    const { service } = makeService({
      managerRepos: { claim: claimRepo },
      benefitBalance,
    });

    const result = await service.withdraw('claim-1', 'emp-1');
    expect(result.reservedAmount).toBe('0.00');
    expect(benefitBalance.release).toHaveBeenCalledWith(
      'balance-1',
      2000,
      expect.anything(),
    );
  });
});

describe('ClaimsService.resubmit — re-run eligibility (not just required fields)', () => {
  it('an amount raised above the policy limit is caught, not silently accepted', async () => {
    const claim = baseClaim({
      status: ClaimStatus.REVISION_REQUIRED,
      claimedAmount: '5000.00',
      policySnapshot: { eligibility: { result: 'ELIGIBLE' } },
    });
    const claimRepo = stubRepo({ findOne: jest.fn().mockResolvedValue(claim) });
    const policyRepo = stubRepo({
      findOne: jest
        .fn()
        .mockResolvedValue(basePolicy({ amountLimit: '50000.00' })),
    });
    const approvalRepo = stubRepo({
      findOne: jest.fn().mockResolvedValue(null),
    });

    const { service } = makeService({
      managerRepos: {
        claim: claimRepo,
        policy: policyRepo,
        approval: approvalRepo,
      },
    });

    const result = await service.resubmit('claim-1', 'emp-1', {
      claimedAmount: 60000,
    });

    // Not blocked (amount-over-limit is FLAGGED, not INELIGIBLE, matching submit()'s
    // semantics) — but the violation must be visible, never silently dropped.
    expect(result.status).toBe(ClaimStatus.RESUBMITTED);
    expect((result.policySnapshot as any).eligibility.result).toBe('FLAGGED');
    expect((result.policySnapshot as any).eligibility.reason).toMatch(
      /exceeds the policy limit/,
    );
  });

  it('a missing required receipt is caught on resubmission when the policy requires one', async () => {
    const claim = baseClaim({ status: ClaimStatus.REVISION_REQUIRED });
    const claimRepo = stubRepo({ findOne: jest.fn().mockResolvedValue(claim) });
    const policyRepo = stubRepo({
      findOne: jest
        .fn()
        .mockResolvedValue(basePolicy({ receiptRequired: true })),
    });
    const receiptRepo = stubRepo({ count: jest.fn().mockResolvedValue(0) });

    const { service } = makeService({
      managerRepos: {
        claim: claimRepo,
        policy: policyRepo,
        receipt: receiptRepo,
      },
    });

    await expect(
      service.resubmit('claim-1', 'emp-1', {} as any),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('a decreased amount adjusts the benefit reservation down', async () => {
    const claim = baseClaim({
      status: ClaimStatus.REVISION_REQUIRED,
      financialTreatmentSnapshot: FinancialTreatment.COMPENSATION_BENEFIT,
      benefitBalanceId: 'balance-1',
      claimedAmount: '2000.00',
      reservedAmount: '2000.00',
    });
    const claimRepo = stubRepo({ findOne: jest.fn().mockResolvedValue(claim) });
    const policyRepo = stubRepo({
      findOne: jest.fn().mockResolvedValue(basePolicy()),
    });
    const approvalRepo = stubRepo({
      findOne: jest.fn().mockResolvedValue(null),
    });
    const benefitBalance = {
      reserve: jest.fn(),
      release: jest.fn(),
      approveConsume: jest.fn(),
      adjustReservation: jest.fn(),
    };

    const { service, manager } = makeService({
      managerRepos: {
        claim: claimRepo,
        policy: policyRepo,
        approval: approvalRepo,
      },
      benefitBalance,
    });

    const result = await service.resubmit('claim-1', 'emp-1', {
      claimedAmount: 1000,
    });
    expect(result.claimedAmount).toBe('1000.00');
    expect(result.reservedAmount).toBe('1000.00');
    expect(benefitBalance.adjustReservation).toHaveBeenCalledWith(
      'balance-1',
      2000,
      1000,
      manager,
    );
  });

  it('an increased amount that exceeds available balance blocks the resubmission', async () => {
    const claim = baseClaim({
      status: ClaimStatus.REVISION_REQUIRED,
      financialTreatmentSnapshot: FinancialTreatment.COMPENSATION_BENEFIT,
      benefitBalanceId: 'balance-1',
      claimedAmount: '1000.00',
      reservedAmount: '1000.00',
    });
    const claimRepo = stubRepo({ findOne: jest.fn().mockResolvedValue(claim) });
    const policyRepo = stubRepo({
      findOne: jest.fn().mockResolvedValue(basePolicy()),
    });
    const benefitBalance = {
      reserve: jest.fn(),
      release: jest.fn(),
      approveConsume: jest.fn(),
      adjustReservation: jest
        .fn()
        .mockRejectedValue(new BadRequestException('Insufficient balance')),
    };

    const { service } = makeService({
      managerRepos: { claim: claimRepo, policy: policyRepo },
      benefitBalance,
    });

    await expect(
      service.resubmit('claim-1', 'emp-1', { claimedAmount: 999999 } as any),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects resubmission by anyone other than the claim owner', async () => {
    const claim = baseClaim({
      status: ClaimStatus.REVISION_REQUIRED,
      employeeId: 'emp-1',
    });
    const claimRepo = stubRepo({ findOne: jest.fn().mockResolvedValue(claim) });
    const { service } = makeService({ managerRepos: { claim: claimRepo } });

    await expect(
      service.resubmit('claim-1', 'someone-else', {} as any),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });
});

describe('ClaimsService — claim/employee-scoped access control (IDOR defense)', () => {
  it("an employee cannot access another employee's claim", async () => {
    const access = {
      employeeIdOf: jest.fn().mockResolvedValue('emp-A'),
      has: jest.fn().mockReturnValue(false),
    };
    const employeeRepo = stubRepo();
    const { service } = makeService({ access, employeeRepo });

    await expect(
      service.assertCanAccessClaim(
        { id: 'user-A', role: UserRole.EMPLOYEE },
        baseClaim({ employeeId: 'emp-B' }),
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('an employee can access their own claim', async () => {
    const access = {
      employeeIdOf: jest.fn().mockResolvedValue('emp-A'),
      has: jest.fn().mockReturnValue(false),
    };
    const { service } = makeService({ access });

    await expect(
      service.assertCanAccessClaim(
        { id: 'user-A', role: UserRole.EMPLOYEE },
        baseClaim({ employeeId: 'emp-A' }),
      ),
    ).resolves.toBeUndefined();
  });

  it("a Manager outside the reporting line cannot access an unrelated employee's claim", async () => {
    const access = {
      employeeIdOf: jest.fn().mockResolvedValue('mgr-emp'),
      has: jest.fn().mockReturnValue(false),
    };
    const employeeRepo = stubRepo({
      findOne: jest
        .fn()
        .mockResolvedValue({ id: 'emp-B', managerId: 'someone-else' }),
    });
    const { service } = makeService({ access, employeeRepo });

    await expect(
      service.assertCanAccessClaim(
        { id: 'mgr-user', role: UserRole.MANAGER },
        baseClaim({ employeeId: 'emp-B' }),
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it("a Manager can access their direct report's claim", async () => {
    const access = {
      employeeIdOf: jest.fn().mockResolvedValue('mgr-emp'),
      has: jest.fn().mockReturnValue(false),
    };
    const employeeRepo = stubRepo({
      findOne: jest
        .fn()
        .mockResolvedValue({ id: 'emp-B', managerId: 'mgr-emp' }),
    });
    const { service } = makeService({ access, employeeRepo });

    await expect(
      service.assertCanAccessClaim(
        { id: 'mgr-user', role: UserRole.MANAGER },
        baseClaim({ employeeId: 'emp-B' }),
      ),
    ).resolves.toBeUndefined();
  });

  it.each([UserRole.HR, UserRole.FINANCE, UserRole.ADMIN])(
    '%s retains broad access regardless of reporting line',
    async (role) => {
      const access = {
        employeeIdOf: jest.fn().mockResolvedValue('other-emp'),
        has: jest.fn().mockReturnValue(true),
      };
      const { service } = makeService({ access });

      await expect(
        service.assertCanAccessClaim(
          { id: 'reviewer-user', role },
          baseClaim({ employeeId: 'emp-B' }),
        ),
      ).resolves.toBeUndefined();
    },
  );

  it('resolveManagerScopeEmployeeIds returns self + direct reports for a Manager', async () => {
    const access = {
      employeeIdOf: jest.fn().mockResolvedValue('mgr-emp'),
      has: jest.fn().mockReturnValue(false),
    };
    const employeeRepo = stubRepo({
      find: jest
        .fn()
        .mockResolvedValue([{ id: 'report-1' }, { id: 'report-2' }]),
    });
    const { service } = makeService({ access, employeeRepo });

    const scope = await service.resolveManagerScopeEmployeeIds({
      id: 'mgr-user',
      role: UserRole.MANAGER,
    });
    expect(scope).toEqual(['mgr-emp', 'report-1', 'report-2']);
  });

  it('resolveManagerScopeEmployeeIds returns null (unrestricted) for HR/Finance/Admin', async () => {
    const access = {
      employeeIdOf: jest.fn(),
      has: jest.fn().mockReturnValue(true),
    };
    const { service } = makeService({ access });

    const scope = await service.resolveManagerScopeEmployeeIds({
      id: 'hr-user',
      role: UserRole.HR,
    });
    expect(scope).toBeNull();
  });
});

describe('ClaimsService.uploadReceipt — status restriction', () => {
  it('rejects a receipt upload on a claim already settled', async () => {
    const claim = baseClaim({ status: ClaimStatus.REIMBURSED });
    const claimRepo = stubRepo({ findOne: jest.fn().mockResolvedValue(claim) });
    const { service } = makeService({ claimRepo });

    await expect(
      service.uploadReceipt(
        'claim-1',
        {
          buffer: Buffer.from('x'),
          originalname: 'r.pdf',
          mimetype: 'application/pdf',
        } as any,
        'user-1',
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('allows a receipt upload while still in flight', async () => {
    const claim = baseClaim({ status: ClaimStatus.MANAGER_REVIEW });
    const claimRepo = stubRepo({ findOne: jest.fn().mockResolvedValue(claim) });
    const receiptRepo = stubRepo();
    const storage = {
      uploadFile: jest.fn().mockResolvedValue('claims/claim-1/receipt.pdf'),
      getSignedUrls: jest.fn(),
    };
    const service = new ClaimsService(
      claimRepo,
      receiptRepo,
      stubRepo(),
      stubRepo(),
      stubRepo(),
      stubRepo(),
      { transaction: jest.fn() } as any,
      { resolve: jest.fn() } as any,
      {
        reserve: jest.fn(),
        release: jest.fn(),
        approveConsume: jest.fn(),
        adjustReservation: jest.fn(),
      } as any,
      { resolve: jest.fn() } as any,
      { createForUser: jest.fn(), sendToDevice: jest.fn() } as any,
      { send: jest.fn() } as any,
      storage as any,
      { record: jest.fn(), diff: jest.fn() } as any,
      { employeeIdOf: jest.fn(), has: jest.fn() } as any,
    );

    const receipt = await service.uploadReceipt(
      'claim-1',
      {
        buffer: Buffer.from('x'),
        originalname: 'r.pdf',
        mimetype: 'application/pdf',
      } as any,
      'user-1',
    );
    expect(receipt).toBeTruthy();
    expect(receiptRepo.save).toHaveBeenCalled();
  });
});

describe('ClaimsService.submit — policy snapshot completeness', () => {
  it('captures the full policy config, not just a subset', async () => {
    const draft = baseClaim({
      status: ClaimStatus.DRAFT,
      submittedAt: null,
      policyId: null,
      policyVersion: null,
    });
    const noMatchQb = {
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      getCount: jest.fn().mockResolvedValue(0),
    };
    const claimRepo = stubRepo({
      findOne: jest.fn().mockResolvedValue(draft),
      createQueryBuilder: jest.fn(() => noMatchQb),
    });
    const approvalRepo = stubRepo();
    const policy = basePolicy({
      duplicateRules: { matchOn: ['employee', 'category', 'expenseDate'] },
      frequencyLimit: { count: 3, periodDays: 30 },
      limitResetCycle: undefined,
      limitResetBasis: undefined,
      eligibilityRules: { minTenureDays: 90 } as any,
      approvalWorkflowId: 'wf-1',
    });
    const policyResolution = { resolve: jest.fn().mockResolvedValue(policy) };

    const { service } = makeService({
      managerRepos: {
        claim: claimRepo,
        approval: approvalRepo,
        employee: stubRepo(),
      },
      policyResolution,
    });

    const result = await service.submit('claim-1', 'emp-1');
    const snapshot = result.policySnapshot as Record<string, any>;
    expect(snapshot.duplicateRules).toEqual({
      matchOn: ['employee', 'category', 'expenseDate'],
    });
    expect(snapshot.frequencyLimit).toEqual({ count: 3, periodDays: 30 });
    expect(snapshot.eligibilityRules).toEqual({ minTenureDays: 90 });
    expect(snapshot.approvalWorkflowId).toBe('wf-1');
    expect(snapshot.amountLimit).toBe('50000.00');
    expect(snapshot.receiptRequired).toBe(false);
  });
});

describe('ClaimsService duplicate detection (fixed getOne() -> existence check across all candidates)', () => {
  it('flags eligibility when a duplicate exists, using getCount (not getOne) so the match need not be the first row', async () => {
    const draft = baseClaim({
      status: ClaimStatus.DRAFT,
      submittedAt: null,
      policyId: null,
      policyVersion: null,
      claimedAmount: '2000.00',
    });
    // Simulates a table where the duplicate is NOT row 1 — getOne() would have
    // been free to return a different, non-matching row first; getCount()
    // over the same WHERE clause always reflects the true match count.
    const qb = {
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      getCount: jest.fn().mockResolvedValue(1),
      getOne: jest.fn(),
    };
    const claimRepo = stubRepo({
      findOne: jest.fn().mockResolvedValue(draft),
      createQueryBuilder: jest.fn(() => qb),
    });
    const approvalRepo = stubRepo();
    const policy = basePolicy({
      duplicateRules: { matchOn: ['employee', 'category', 'amount'] },
    });
    const policyResolution = { resolve: jest.fn().mockResolvedValue(policy) };

    const { service } = makeService({
      managerRepos: {
        claim: claimRepo,
        approval: approvalRepo,
        employee: stubRepo(),
      },
      policyResolution,
    });

    const result = await service.submit('claim-1', 'emp-1');
    expect(qb.getCount).toHaveBeenCalled();
    expect(qb.getOne).not.toHaveBeenCalled();
    expect((result.policySnapshot as any).eligibility.result).toBe('FLAGGED');
    expect((result.policySnapshot as any).eligibility.reason).toMatch(
      /duplicate/i,
    );
  });

  it('folds a receiptHash rule into the same query as an EXISTS subquery rather than a separate single-row comparison', async () => {
    const draft = baseClaim({
      status: ClaimStatus.DRAFT,
      submittedAt: null,
      policyId: null,
      policyVersion: null,
    });
    const qb = {
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      getCount: jest.fn().mockResolvedValue(0),
    };
    const claimRepo = stubRepo({
      findOne: jest.fn().mockResolvedValue(draft),
      createQueryBuilder: jest.fn(() => qb),
    });
    const receiptRepo = stubRepo({
      find: jest.fn().mockResolvedValue([{ fileHash: 'abc123' }]),
    });
    const approvalRepo = stubRepo();
    const policy = basePolicy({ duplicateRules: { matchOn: ['receiptHash'] } });
    const policyResolution = { resolve: jest.fn().mockResolvedValue(policy) };

    const { service } = makeService({
      managerRepos: {
        claim: claimRepo,
        approval: approvalRepo,
        employee: stubRepo(),
        receipt: receiptRepo,
      },
      policyResolution,
    });

    await service.submit('claim-1', 'emp-1');
    const existsCall = qb.andWhere.mock.calls.find(
      (c: any[]) => typeof c[0] === 'string' && c[0].includes('EXISTS'),
    );
    expect(existsCall).toBeTruthy();
    expect(existsCall[1]).toEqual({ hashes: ['abc123'] });
  });
});

describe('ClaimsService.processSettlement', () => {
  function settledClaim(overrides: Partial<Claim> = {}) {
    return baseClaim({
      status: ClaimStatus.PAYMENT_PENDING,
      approvedAmount: '8500.00',
      ...overrides,
    });
  }

  it('PROCESSING moves a reimbursement claim to PAYMENT_PROCESSING', async () => {
    const claim = settledClaim();
    const claimRepo = stubRepo({ findOne: jest.fn().mockResolvedValue(claim) });
    const settlementRepo = stubRepo({
      findOne: jest.fn().mockResolvedValue({
        id: 's1',
        claimId: 'claim-1',
        settlementType: SettlementType.REIMBURSEMENT,
        status: 'PENDING',
      }),
    });
    const { service } = makeService({ claimRepo, settlementRepo });

    const result = await service.processSettlement('claim-1', {
      stage: 'PROCESSING' as any,
    });
    expect(result.status).toBe(ClaimStatus.PAYMENT_PROCESSING);
  });

  it('COMPLETE moves a reimbursement claim to REIMBURSED and records payment details', async () => {
    const claim = settledClaim({ status: ClaimStatus.PAYMENT_PROCESSING });
    const claimRepo = stubRepo({ findOne: jest.fn().mockResolvedValue(claim) });
    const settlement = {
      id: 's1',
      claimId: 'claim-1',
      settlementType: SettlementType.REIMBURSEMENT,
      status: 'PROCESSING',
    };
    const settlementRepo = stubRepo({
      findOne: jest.fn().mockResolvedValue(settlement),
    });
    const { service } = makeService({ claimRepo, settlementRepo });

    const result = await service.processSettlement('claim-1', {
      stage: 'COMPLETE' as any,
      paymentReference: 'NEFT-123',
      paymentMethod: 'Bank transfer',
    });
    expect(result.status).toBe(ClaimStatus.REIMBURSED);
    expect(result.settledAt).toBeTruthy();
    expect(settlementRepo.save).toHaveBeenCalledWith(
      expect.objectContaining({
        status: 'COMPLETED',
        paymentReference: 'NEFT-123',
        paymentMethod: 'Bank transfer',
      }),
    );
  });

  it('COMPLETE moves a payroll-settlement claim to SETTLED, not REIMBURSED', async () => {
    const claim = settledClaim({ status: ClaimStatus.PAYROLL_PROCESSING });
    const claimRepo = stubRepo({ findOne: jest.fn().mockResolvedValue(claim) });
    const settlement = {
      id: 's1',
      claimId: 'claim-1',
      settlementType: SettlementType.PAYROLL_SETTLEMENT,
      status: 'PROCESSING',
    };
    const settlementRepo = stubRepo({
      findOne: jest.fn().mockResolvedValue(settlement),
    });
    const { service } = makeService({ claimRepo, settlementRepo });

    const result = await service.processSettlement('claim-1', {
      stage: 'COMPLETE' as any,
    });
    expect(result.status).toBe(ClaimStatus.SETTLED);
  });

  it('rejects settling a claim that is not awaiting settlement', async () => {
    const claim = baseClaim({ status: ClaimStatus.MANAGER_REVIEW });
    const claimRepo = stubRepo({ findOne: jest.fn().mockResolvedValue(claim) });
    const { service } = makeService({ claimRepo });

    await expect(
      service.processSettlement('claim-1', { stage: 'PROCESSING' as any }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects settling twice (already REIMBURSED)', async () => {
    const claim = settledClaim({ status: ClaimStatus.REIMBURSED });
    const claimRepo = stubRepo({ findOne: jest.fn().mockResolvedValue(claim) });
    const { service } = makeService({ claimRepo });

    await expect(
      service.processSettlement('claim-1', { stage: 'COMPLETE' as any }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});

/**
 * Full end-to-end chains matching the spec's own worked examples, driven
 * entirely through ClaimsService's public API (submit -> decide -> decide ->
 * processSettlement), asserting the exact numbers/state at each hop.
 */
describe('End-to-end scenarios', () => {
  it('Scenario 1 — Business Travel: submit -> Manager approves -> Finance partially approves -> settlement -> REIMBURSED', async () => {
    const claimRepo = stubRepo();
    const approvalRepo = stubRepo();
    const settlementRepo = stubRepo();
    const employeeRepo = stubRepo({
      findOne: jest
        .fn()
        .mockResolvedValue({ id: 'emp-1', user: { id: 'claimant-user' } }),
    });
    const policy = basePolicy({
      amountLimit: '50000.00',
      settlementType: SettlementType.REIMBURSEMENT,
    });
    const policyResolution = { resolve: jest.fn().mockResolvedValue(policy) };
    const approvalRouting = {
      resolve: jest
        .fn()
        .mockResolvedValueOnce({
          approverId: 'manager-user-1',
          isAdminEscalation: false,
        }) // step 1 on submit
        .mockResolvedValueOnce({
          approverId: 'finance-user-1',
          isAdminEscalation: false,
        }), // step 2 on manager approve
    };

    const { service } = makeService({
      claimRepo,
      settlementRepo,
      managerRepos: {
        claim: claimRepo,
        approval: approvalRepo,
        policy: stubRepo({ findOne: jest.fn().mockResolvedValue(policy) }),
        employee: employeeRepo,
        settlement: settlementRepo,
      },
      policyResolution,
      approvalRouting,
    });

    // 1. Submit a draft ₹9,000 claim.
    const draft = baseClaim({
      status: ClaimStatus.DRAFT,
      submittedAt: null,
      policyId: null,
      policyVersion: null,
      claimedAmount: '9000.00',
    });
    claimRepo.findOne.mockResolvedValueOnce(draft);
    const submitted = await service.submit('claim-1', 'emp-1');
    expect(submitted.status).toBe(ClaimStatus.MANAGER_REVIEW);
    expect(submitted.currentStepOrder).toBe(1);

    // 2. Manager approves in full -> hands off to Finance.
    claimRepo.findOne.mockResolvedValueOnce(submitted);
    approvalRepo.findOne.mockResolvedValueOnce(
      pendingApprovalRow({ workflowStep: 1, approverId: 'manager-user-1' }),
    );
    const afterManager = await service.decide(
      'claim-1',
      { id: 'manager-user-1', role: UserRole.MANAGER },
      {
        action: 'APPROVE' as any,
      },
    );
    expect(afterManager.status).toBe(ClaimStatus.FINANCE_REVIEW);
    expect(afterManager.currentStepOrder).toBe(2);

    // 3. Finance partially approves: ₹8,500 of ₹9,000.
    claimRepo.findOne.mockResolvedValueOnce(afterManager);
    approvalRepo.findOne.mockResolvedValueOnce(
      pendingApprovalRow({
        workflowStep: 2,
        approverId: 'finance-user-1',
        approverType: ApproverType.FINANCE,
      }),
    );
    const afterFinance = await service.decide(
      'claim-1',
      { id: 'finance-user-1', role: UserRole.FINANCE },
      {
        action: 'PARTIALLY_APPROVE' as any,
        approvedAmount: 8500,
        reason: 'Excess meal spend',
      },
    );
    expect(afterFinance.status).toBe(ClaimStatus.PAYMENT_PENDING);
    expect(afterFinance.claimedAmount).toBe('9000.00');
    expect(afterFinance.approvedAmount).toBe('8500.00');
    expect(afterFinance.rejectedAmount).toBe('500.00');

    // 4. Settlement: processing -> reimbursed, for exactly the approved amount.
    claimRepo.findOne.mockResolvedValueOnce(afterFinance);
    settlementRepo.findOne.mockResolvedValueOnce({
      id: 's1',
      claimId: 'claim-1',
      settlementType: SettlementType.REIMBURSEMENT,
      status: 'PENDING',
    });
    const processing = await service.processSettlement('claim-1', {
      stage: 'PROCESSING' as any,
    });
    expect(processing.status).toBe(ClaimStatus.PAYMENT_PROCESSING);

    claimRepo.findOne.mockResolvedValueOnce(processing);
    settlementRepo.findOne.mockResolvedValueOnce({
      id: 's1',
      claimId: 'claim-1',
      settlementType: SettlementType.REIMBURSEMENT,
      status: 'PROCESSING',
    });
    const final = await service.processSettlement('claim-1', {
      stage: 'COMPLETE' as any,
      paymentReference: 'NEFT-2026-08123',
    });
    expect(final.status).toBe(ClaimStatus.REIMBURSED);
    expect(final.approvedAmount).toBe('8500.00');
  });

  it('Scenario 2 — Internet & Mobile benefit: submit reserves -> Manager approves -> HR approves consumes -> settlement -> SETTLED', async () => {
    const claimRepo = stubRepo();
    const approvalRepo = stubRepo();
    const settlementRepo = stubRepo();
    const employeeRepo = stubRepo({
      findOne: jest.fn().mockResolvedValue({
        id: 'emp-1',
        user: { id: 'claimant-user' },
        dateOfJoining: new Date('2023-01-01'),
      }),
    });
    const policy = basePolicy({
      approvalWorkflow: {
        steps: [
          {
            order: 1,
            approverType: ApproverType.REPORTING_MANAGER,
            reviewStatus: ClaimStatus.MANAGER_REVIEW,
            approvedStatus: ClaimStatus.MANAGER_APPROVED,
          },
          {
            order: 2,
            approverType: ApproverType.HR,
            role: UserRole.HR,
            reviewStatus: ClaimStatus.HR_REVIEW,
          },
        ],
      } as any,
      financialTreatment: FinancialTreatment.COMPENSATION_BENEFIT,
      reserveBenefitBalance: true,
      settlementType: SettlementType.PAYROLL_SETTLEMENT,
      amountLimit: '24000.00',
    });
    const policyResolution = { resolve: jest.fn().mockResolvedValue(policy) };
    const approvalRouting = {
      resolve: jest
        .fn()
        .mockResolvedValueOnce({
          approverId: 'manager-user-1',
          isAdminEscalation: false,
        })
        .mockResolvedValueOnce({
          approverId: 'hr-user-1',
          isAdminEscalation: false,
        }),
    };
    const benefitBalance = {
      reserve: jest.fn().mockResolvedValue({ id: 'balance-1' }),
      release: jest.fn(),
      approveConsume: jest.fn(),
      adjustReservation: jest.fn(),
    };

    const { service } = makeService({
      claimRepo,
      settlementRepo,
      managerRepos: {
        claim: claimRepo,
        approval: approvalRepo,
        policy: stubRepo({ findOne: jest.fn().mockResolvedValue(policy) }),
        employee: employeeRepo,
        settlement: settlementRepo,
      },
      policyResolution,
      approvalRouting,
      benefitBalance,
    });

    // 1. Submit a ₹2,000 benefit claim — reserves against the balance.
    const draft = baseClaim({
      status: ClaimStatus.DRAFT,
      submittedAt: null,
      policyId: null,
      policyVersion: null,
      claimedAmount: '2000.00',
      financialTreatmentSnapshot: FinancialTreatment.COMPENSATION_BENEFIT,
    });
    claimRepo.findOne.mockResolvedValueOnce(draft);
    const submitted = await service.submit('claim-1', 'emp-1');
    expect(submitted.benefitBalanceId).toBe('balance-1');
    expect(submitted.reservedAmount).toBe('2000.00');
    expect(benefitBalance.reserve).toHaveBeenCalledWith(
      expect.objectContaining({ employeeId: 'emp-1', amount: 2000 }),
      expect.anything(),
    );

    // 2. Manager approves -> hands off to HR.
    claimRepo.findOne.mockResolvedValueOnce(submitted);
    approvalRepo.findOne.mockResolvedValueOnce(
      pendingApprovalRow({ workflowStep: 1, approverId: 'manager-user-1' }),
    );
    const afterManager = await service.decide(
      'claim-1',
      { id: 'manager-user-1', role: UserRole.MANAGER },
      {
        action: 'APPROVE' as any,
      },
    );
    expect(afterManager.status).toBe(ClaimStatus.HR_REVIEW);

    // 3. HR approves in full -> reservation consumed, moves to payroll settlement.
    claimRepo.findOne.mockResolvedValueOnce(afterManager);
    approvalRepo.findOne.mockResolvedValueOnce(
      pendingApprovalRow({
        workflowStep: 2,
        approverId: 'hr-user-1',
        approverType: ApproverType.HR,
      }),
    );
    const afterHr = await service.decide(
      'claim-1',
      { id: 'hr-user-1', role: UserRole.HR },
      { action: 'APPROVE' as any },
    );
    expect(afterHr.status).toBe(ClaimStatus.PAYROLL_PENDING);
    expect(afterHr.approvedAmount).toBe('2000.00');
    expect(benefitBalance.approveConsume).toHaveBeenCalledWith(
      'balance-1',
      2000,
      2000,
      expect.anything(),
    );

    // 4. Settlement -> SETTLED (payroll, not reimbursement).
    claimRepo.findOne.mockResolvedValueOnce(afterHr);
    settlementRepo.findOne.mockResolvedValueOnce({
      id: 's1',
      claimId: 'claim-1',
      settlementType: SettlementType.PAYROLL_SETTLEMENT,
      status: 'PENDING',
    });
    const processing = await service.processSettlement('claim-1', {
      stage: 'PROCESSING' as any,
    });
    expect(processing.status).toBe(ClaimStatus.PAYROLL_PROCESSING);

    claimRepo.findOne.mockResolvedValueOnce(processing);
    settlementRepo.findOne.mockResolvedValueOnce({
      id: 's1',
      claimId: 'claim-1',
      settlementType: SettlementType.PAYROLL_SETTLEMENT,
      status: 'PROCESSING',
    });
    const final = await service.processSettlement('claim-1', {
      stage: 'COMPLETE' as any,
    });
    expect(final.status).toBe(ClaimStatus.SETTLED);
  });
});
