import { ApprovalRoutingService } from './approval-routing.service';
import { ApproverType } from './entities/claim.enums';
import { UserRole } from '../users/entities/user.entity';

function makeRepos(employees: any[], users: any[]) {
  const employeeRepo = {
    findOne: jest.fn(({ where: { id } }: any) =>
      Promise.resolve(employees.find((e) => e.id === id) ?? null),
    ),
  };
  const userRepo = {
    find: jest.fn(({ where: { role } }: any) =>
      Promise.resolve(
        users
          .filter((u) => u.role === role && u.isActive)
          .sort((a, b) => a.createdAt - b.createdAt),
      ),
    ),
  };
  return { employeeRepo, userRepo };
}

/**
 * A project finance roster. Empty by default, which is what keeps every
 * pre-existing case in this file meaningful: with no roster, PROJECT_FINANCE_TEAM
 * and FINANCE both fall through to the role pool exactly as they did before
 * per-project ownership existed.
 */
function makeFinanceTeam(roster: Record<string, string[]> = {}) {
  return {
    approverFor: jest.fn(
      async (projectId?: string | null, excludeUserId?: string) => {
        if (!projectId) return null;
        const owners = (roster[projectId] ?? []).filter(
          (id) => id !== excludeUserId,
        );
        return owners[0] ?? null;
      },
    ),
  };
}

describe('ApprovalRoutingService', () => {
  it("resolves REPORTING_MANAGER to the claimant's manager, and never to the claimant", async () => {
    const employees = [
      { id: 'emp-1', managerId: 'emp-2', user: { id: 'user-1' } },
      { id: 'emp-2', managerId: null, user: { id: 'user-2' } },
    ];
    const users = [
      { id: 'user-2', role: UserRole.MANAGER, isActive: true, createdAt: 1 },
    ];
    const { employeeRepo, userRepo } = makeRepos(employees, users);
    const service = new ApprovalRoutingService(
      employeeRepo as any,
      userRepo as any,
      makeFinanceTeam() as any,
    );

    const result = await service.resolve(
      {
        order: 1,
        approverType: ApproverType.REPORTING_MANAGER,
        reviewStatus: 'MANAGER_REVIEW' as any,
      },
      'emp-1',
    );
    expect(result).toEqual({ approverId: 'user-2', isAdminEscalation: false });
  });

  // A data error (managerId pointing back at the claimant, or a report who
  // manages themself) must never result in self-approval — this is the
  // non-negotiable "never allow self-approval" rule.
  it('falls back to the MANAGER role pool when the resolved manager is the claimant themself', async () => {
    const employees = [
      { id: 'emp-1', managerId: 'emp-1', user: { id: 'user-1' } },
    ];
    const users = [
      { id: 'user-1', role: UserRole.MANAGER, isActive: true, createdAt: 1 },
      { id: 'user-3', role: UserRole.MANAGER, isActive: true, createdAt: 2 },
    ];
    const { employeeRepo, userRepo } = makeRepos(employees, users);
    const service = new ApprovalRoutingService(
      employeeRepo as any,
      userRepo as any,
      makeFinanceTeam() as any,
    );

    const result = await service.resolve(
      {
        order: 1,
        approverType: ApproverType.REPORTING_MANAGER,
        reviewStatus: 'MANAGER_REVIEW' as any,
      },
      'emp-1',
    );
    expect(result).toEqual({ approverId: 'user-3', isAdminEscalation: false });
  });

  // No manager set at all, and nobody else holds MANAGER -> Admin must become
  // the ACTUAL approver (an assignment), not merely be notified.
  it('escalates to Admin when no eligible non-claimant manager exists anywhere', async () => {
    const employees = [
      { id: 'emp-1', managerId: null, user: { id: 'user-1' } },
    ];
    const users = [
      { id: 'admin-1', role: UserRole.ADMIN, isActive: true, createdAt: 1 },
    ];
    const { employeeRepo, userRepo } = makeRepos(employees, users);
    const service = new ApprovalRoutingService(
      employeeRepo as any,
      userRepo as any,
      makeFinanceTeam() as any,
    );

    const result = await service.resolve(
      {
        order: 1,
        approverType: ApproverType.REPORTING_MANAGER,
        reviewStatus: 'MANAGER_REVIEW' as any,
      },
      'emp-1',
    );
    expect(result).toEqual({ approverId: 'admin-1', isAdminEscalation: true });
  });

  it('resolves a FINANCE step to a Finance-role user excluding the claimant', async () => {
    const employees = [
      { id: 'emp-1', managerId: null, user: { id: 'finance-1' } },
    ];
    const users = [
      { id: 'finance-1', role: UserRole.FINANCE, isActive: true, createdAt: 1 },
      { id: 'finance-2', role: UserRole.FINANCE, isActive: true, createdAt: 2 },
    ];
    const { employeeRepo, userRepo } = makeRepos(employees, users);
    const service = new ApprovalRoutingService(
      employeeRepo as any,
      userRepo as any,
      makeFinanceTeam() as any,
    );

    const result = await service.resolve(
      {
        order: 2,
        approverType: ApproverType.FINANCE,
        role: UserRole.FINANCE,
        reviewStatus: 'FINANCE_REVIEW' as any,
      },
      'emp-1',
    );
    expect(result).toEqual({
      approverId: 'finance-2',
      isAdminEscalation: false,
    });
  });

  // DEPARTMENT_MANAGER/PROJECT_MANAGER are not resolvable (no department-head
  // or per-project approver-of-record exists) — they must never silently
  // alias to REPORTING_MANAGER. The safe behavior is a straight Admin
  // escalation.
  it.each([ApproverType.DEPARTMENT_MANAGER, ApproverType.PROJECT_MANAGER])(
    '%s escalates straight to Admin rather than aliasing to REPORTING_MANAGER',
    async (approverType) => {
      const employees = [
        { id: 'emp-1', managerId: 'emp-2', user: { id: 'user-1' } },
        { id: 'emp-2', managerId: null, user: { id: 'user-2' } },
      ];
      const users = [
        { id: 'user-2', role: UserRole.MANAGER, isActive: true, createdAt: 1 },
        { id: 'admin-1', role: UserRole.ADMIN, isActive: true, createdAt: 1 },
      ];
      const { employeeRepo, userRepo } = makeRepos(employees, users);
      const service = new ApprovalRoutingService(
        employeeRepo as any,
        userRepo as any,
        makeFinanceTeam() as any,
      );

      const result = await service.resolve(
        { order: 1, approverType, reviewStatus: 'MANAGER_REVIEW' as any },
        'emp-1',
      );
      // Must NOT resolve to emp-1's actual reporting manager (user-2) —
      // that would be the REPORTING_MANAGER alias this fix removes.
      expect(result).toEqual({
        approverId: 'admin-1',
        isAdminEscalation: true,
      });
    },
  );

  it('escalates to Admin when the claimant is the only holder of the required role', async () => {
    const employees = [
      { id: 'emp-1', managerId: null, user: { id: 'finance-1' } },
    ];
    const users = [
      { id: 'finance-1', role: UserRole.FINANCE, isActive: true, createdAt: 1 },
      { id: 'admin-1', role: UserRole.ADMIN, isActive: true, createdAt: 1 },
    ];
    const { employeeRepo, userRepo } = makeRepos(employees, users);
    const service = new ApprovalRoutingService(
      employeeRepo as any,
      userRepo as any,
      makeFinanceTeam() as any,
    );

    const result = await service.resolve(
      {
        order: 2,
        approverType: ApproverType.FINANCE,
        role: UserRole.FINANCE,
        reviewStatus: 'FINANCE_REVIEW' as any,
      },
      'emp-1',
    );
    expect(result).toEqual({ approverId: 'admin-1', isAdminEscalation: true });
  });
});
