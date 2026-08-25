/**
 * Per-project finance ownership, and the routing that depends on it.
 *
 * The rule under test is the one the module previously could not express:
 * a claim booked to a project is decided by the finance analyst who carries
 * THAT project's spend — not by whichever holder of the finance role happens to
 * sort first. The fallbacks matter just as much, because an unrostered project
 * must not strand a reimbursement.
 */
import { ProjectFinanceTeamService } from './project-finance-team.service';
import { ApprovalRoutingService } from './approval-routing.service';
import { ApproverType } from './entities/claim.enums';
import { UserRole } from '../users/entities/user.entity';
import { BadRequestException, NotFoundException } from '@nestjs/common';

const ATLAS = 'proj-atlas';
const ORION = 'proj-orion';
/** Rostered to nobody — exercises the fallback path. */
const GHOST = 'proj-ghost';

const KAVYA = { id: 'user-kavya', email: 'finance.atlas@hrms.com', role: UserRole.FINANCE, isActive: true, createdAt: 1 };
const NIKHIL = { id: 'user-nikhil', email: 'finance.orion@hrms.com', role: UserRole.FINANCE, isActive: true, createdAt: 2 };
const MEERA = { id: 'user-meera', email: 'hr@hrms.com', role: UserRole.HR, isActive: true, createdAt: 3 };
const ADMIN = { id: 'user-admin', email: 'admin@hrms.com', role: UserRole.ADMIN, isActive: true, createdAt: 4 };

/** Repository doubles over plain arrays. */
function build(
  members: any[] = [],
  users: any[] = [KAVYA, NIKHIL, MEERA, ADMIN],
  projects: any[] = [{ id: ATLAS, name: 'Atlas' }, { id: ORION, name: 'Orion' }, { id: GHOST, name: 'Ghost' }],
) {
  const match = (row: any, where: any) =>
    Object.entries(where ?? {}).every(([k, v]) => row[k] === v);

  const memberRepo: any = {
    find: jest.fn(async (o: any) => members.filter((m) => match(m, o?.where))),
    findOne: jest.fn(async (o: any) => members.find((m) => match(m, o?.where)) ?? null),
    count: jest.fn(async (o: any) => members.filter((m) => match(m, o?.where)).length),
    create: jest.fn((d: any) => ({ ...d })),
    save: jest.fn(async (m: any) => {
      if (!m.id) { m.id = `fm-${members.length + 1}`; members.push(m); }
      return m;
    }),
    remove: jest.fn(async (m: any) => { members.splice(members.indexOf(m), 1); return m; }),
    update: jest.fn(async (where: any, patch: any) => {
      members.filter((m) => match(m, where)).forEach((m) => Object.assign(m, patch));
      return { affected: 1 };
    }),
  };
  const userRepo: any = {
    find: jest.fn(async (o: any) => {
      const where = o?.where;
      if (Array.isArray(where)) return users.filter((u) => where.some((w: any) => match(u, w)));
      return users.filter((u) => match(u, where)).sort((a, b) => a.createdAt - b.createdAt);
    }),
    findOne: jest.fn(async (o: any) => users.find((u) => match(u, o?.where)) ?? null),
  };
  const projectRepo: any = {
    findOne: jest.fn(async (o: any) => projects.find((p) => match(p, o?.where)) ?? null),
  };
  const employeeRepo: any = { findOne: jest.fn(async () => null) };

  const finance = new ProjectFinanceTeamService(memberRepo, projectRepo, userRepo, employeeRepo);
  return { finance, memberRepo, userRepo, members };
}

/** Routing service wired to a real roster service. */
function buildRouting(members: any[], employees: any[], users = [KAVYA, NIKHIL, MEERA, ADMIN]) {
  const { finance } = build(members, users);
  const employeeRepo: any = {
    findOne: jest.fn(async (o: any) =>
      employees.find((e) => e.id === o?.where?.id) ?? null),
  };
  const userRepo: any = {
    find: jest.fn(async (o: any) => {
      const where = o?.where;
      if (Array.isArray(where)) {
        const ids = where.map((w: any) => w.id);
        return users.filter((u) => ids.includes(u.id) && u.isActive);
      }
      return users
        .filter((u) => u.role === where?.role && u.isActive)
        .sort((a, b) => a.createdAt - b.createdAt);
    }),
  };
  return new ApprovalRoutingService(employeeRepo, userRepo, finance);
}

const ROSTERED = [
  { id: 'fm-1', projectId: ATLAS, userId: KAVYA.id, isPrimary: true },
  { id: 'fm-2', projectId: ORION, userId: NIKHIL.id, isPrimary: true },
];

const EMPLOYEES = [
  { id: 'emp-rahul', managerId: 'emp-mgr', user: { id: 'user-rahul' } },
  { id: 'emp-kavya', managerId: 'emp-mgr', user: { id: KAVYA.id } },
];

const step = (approverType: ApproverType, role?: UserRole) =>
  ({ order: 1, approverType, role, reviewStatus: 'FINANCE_REVIEW' as any });

/* ── The roster itself ── */

describe('ProjectFinanceTeamService', () => {
  it('returns the approver-of-record for a project', async () => {
    const { finance } = build(ROSTERED);
    await expect(finance.approverFor(ATLAS)).resolves.toBe(KAVYA.id);
    await expect(finance.approverFor(ORION)).resolves.toBe(NIKHIL.id);
  });

  it('returns null for an unrostered project, so the caller can fall back', async () => {
    const { finance } = build(ROSTERED);
    await expect(finance.approverFor(GHOST)).resolves.toBeNull();
    await expect(finance.approverFor(null)).resolves.toBeNull();
  });

  it('never returns the claimant, even when they own the project', async () => {
    // Self-approval has to stay impossible on the project path too, not just
    // through the role-pool one.
    const { finance } = build(ROSTERED);
    await expect(finance.approverFor(ATLAS, KAVYA.id)).resolves.toBeNull();
  });

  it('prefers the primary over other assigned members', async () => {
    const roster = [
      { id: 'a', projectId: ATLAS, userId: NIKHIL.id, isPrimary: false },
      { id: 'b', projectId: ATLAS, userId: KAVYA.id, isPrimary: true },
    ];
    const { finance } = build(roster);
    await expect(finance.approverFor(ATLAS)).resolves.toBe(KAVYA.id);
  });

  it('skips a deactivated owner rather than routing to someone who cannot act', async () => {
    const inactive = { ...KAVYA, isActive: false };
    const { finance } = build(
      [{ id: 'a', projectId: ATLAS, userId: KAVYA.id, isPrimary: true }],
      [inactive, NIKHIL, ADMIN],
    );
    await expect(finance.approverFor(ATLAS)).resolves.toBeNull();
  });

  it('refuses to put a non-finance user on a roster', async () => {
    // It would make them an approver-of-record for money.
    const { finance } = build([]);
    await expect(
      finance.add(ATLAS, { userId: MEERA.id }, { id: ADMIN.id }),
    ).rejects.toThrow(BadRequestException);
  });

  it('refuses a deactivated finance user, and an unknown project', async () => {
    const { finance } = build([], [{ ...KAVYA, isActive: false }, ADMIN]);
    await expect(
      finance.add(ATLAS, { userId: KAVYA.id }, { id: ADMIN.id }),
    ).rejects.toThrow(BadRequestException);
    await expect(
      finance.add('proj-nope', { userId: KAVYA.id }, { id: ADMIN.id }),
    ).rejects.toThrow(NotFoundException);
  });

  it('makes the first assignee the owner, so no project has reviewers but no owner', async () => {
    const { finance } = build([]);
    const m = await finance.add(ATLAS, { userId: KAVYA.id }, { id: ADMIN.id });
    expect(m.isPrimary).toBe(true);
  });

  it('is idempotent on re-add, but still honours a promotion', async () => {
    const members: any[] = [];
    const { finance } = build(members);
    await finance.add(ATLAS, { userId: KAVYA.id }, { id: ADMIN.id });
    await finance.add(ATLAS, { userId: NIKHIL.id }, { id: ADMIN.id });
    expect(members).toHaveLength(2);

    await finance.add(ATLAS, { userId: NIKHIL.id, isPrimary: true }, { id: ADMIN.id });
    expect(members).toHaveLength(2); // no duplicate row
    expect(members.find((m) => m.userId === NIKHIL.id).isPrimary).toBe(true);
    expect(members.find((m) => m.userId === KAVYA.id).isPrimary).toBe(false);
  });

  it('scopes a finance user to their own projects', async () => {
    const { finance } = build(ROSTERED);
    await expect(finance.projectIdsFor(KAVYA.id)).resolves.toEqual([ATLAS]);
    await expect(finance.isAssigned(KAVYA.id, ORION)).resolves.toBe(false);
    await expect(finance.isUnrostered(GHOST)).resolves.toBe(true);
  });
});

/* ── Routing through it ── */

describe('ApprovalRoutingService — PROJECT_FINANCE_TEAM', () => {
  it('routes to the finance owner of the claim’s project', async () => {
    const routing = buildRouting(ROSTERED, EMPLOYEES);
    const atlas = await routing.resolve(
      step(ApproverType.PROJECT_FINANCE_TEAM, UserRole.FINANCE),
      'emp-rahul',
      { projectId: ATLAS },
    );
    expect(atlas.approverId).toBe(KAVYA.id);
    expect(atlas.isAdminEscalation).toBe(false);

    // Same step, different project → a different approver. This is the whole
    // point: before the roster existed, both of these resolved identically.
    const orion = await routing.resolve(
      step(ApproverType.PROJECT_FINANCE_TEAM, UserRole.FINANCE),
      'emp-rahul',
      { projectId: ORION },
    );
    expect(orion.approverId).toBe(NIKHIL.id);
  });

  it('falls back to the finance role pool when the project has no roster', async () => {
    // An unrostered project is a configuration gap, not a reason to escalate
    // every claim on a new project to Admin.
    const routing = buildRouting(ROSTERED, EMPLOYEES);
    const r = await routing.resolve(
      step(ApproverType.PROJECT_FINANCE_TEAM, UserRole.FINANCE),
      'emp-rahul',
      { projectId: GHOST },
    );
    expect([KAVYA.id, NIKHIL.id]).toContain(r.approverId);
    expect(r.isAdminEscalation).toBe(false);
  });

  it('falls back when the claim has no project at all', async () => {
    // Benefit and compensation claims belong to a person, not a project.
    const routing = buildRouting(ROSTERED, EMPLOYEES);
    const r = await routing.resolve(
      step(ApproverType.PROJECT_FINANCE_TEAM, UserRole.FINANCE),
      'emp-rahul',
      {},
    );
    expect([KAVYA.id, NIKHIL.id]).toContain(r.approverId);
  });

  it('never routes a claim back to its own claimant', async () => {
    // Kavya owns Atlas AND raised this claim: the roster must be skipped and
    // the pool must exclude her too.
    const routing = buildRouting(ROSTERED, EMPLOYEES);
    const r = await routing.resolve(
      step(ApproverType.PROJECT_FINANCE_TEAM, UserRole.FINANCE),
      'emp-kavya',
      { projectId: ATLAS },
    );
    expect(r.approverId).not.toBe(KAVYA.id);
    expect(r.approverId).toBe(NIKHIL.id);
  });

  it('escalates to Admin when no finance user can act at all', async () => {
    const routing = buildRouting([], EMPLOYEES, [MEERA, ADMIN]);
    const r = await routing.resolve(
      step(ApproverType.PROJECT_FINANCE_TEAM, UserRole.FINANCE),
      'emp-rahul',
      { projectId: GHOST },
    );
    expect(r.approverId).toBe(ADMIN.id);
    expect(r.isAdminEscalation).toBe(true);
  });
});

describe('ApprovalRoutingService — plain FINANCE steps are project-aware', () => {
  it('prefers the project’s owner over the arbitrary first finance user', async () => {
    // `firstNonClaimantWithRole(FINANCE)` returns Kavya (createdAt 1) for every
    // claim. On an Orion claim that is the wrong analyst, and wrong in a way
    // nobody notices until someone approves spend they do not carry.
    const routing = buildRouting(ROSTERED, EMPLOYEES);
    const r = await routing.resolve(
      step(ApproverType.FINANCE, UserRole.FINANCE),
      'emp-rahul',
      { projectId: ORION },
    );
    expect(r.approverId).toBe(NIKHIL.id);
  });

  it('keeps the old role-pool behaviour when there is no project', async () => {
    // Existing workflows must not change shape just because the column exists.
    const routing = buildRouting(ROSTERED, EMPLOYEES);
    const r = await routing.resolve(
      step(ApproverType.FINANCE, UserRole.FINANCE),
      'emp-rahul',
      {},
    );
    expect(r.approverId).toBe(KAVYA.id); // first by createdAt, as before
  });
});
