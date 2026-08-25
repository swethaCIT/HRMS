/**
 * Expense reimbursement rules.
 *
 * The cases here are the ones where being wrong moves real money: who may
 * decide a claim, what states a payout is reachable from, and whether the
 * rupee→paise conversion is exact. The routing tests double as the spec for
 * "the corresponding project finance team" — a claim is reviewed by the finance
 * members of its own project, and by nobody else.
 */
import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { ExpensesService, toPaise, toRupees } from './expenses.service';
import { FinanceTeamService } from './finance-team.service';
import {
  ExpenseClaim,
  ExpenseClaimStatus,
  PayoutMethod,
} from './entities/expense-claim.entity';
import { ExpenseClaimAttachment } from './entities/expense-attachment.entity';
import { ExpenseClaimEvent } from './entities/expense-claim-event.entity';
import { ProjectFinanceMember } from './entities/project-finance-member.entity';
import { Project } from '../projects/entities/project.entity';
import { Employee } from '../employees/entities/employee.entity';
import { User, UserRole } from '../users/entities/user.entity';
import { StorageService } from '../storage/storage.service';
import { MailService } from '../mail/mail.service';
import { NotificationsService } from '../notifications/notifications.service';
import { UsersService } from '../users/users.service';

/* ── Fixtures ── */

const ATLAS = 'proj-atlas';
const ORION = 'proj-orion';
/** A project nobody was ever assigned to — exercises the unrouted fallback. */
const GHOST = 'proj-ghost';

const FINANCE_ATLAS: User = {
  id: 'user-fin-atlas',
  email: 'finance.atlas@hrms.com',
  role: UserRole.FINANCE,
  isActive: true,
} as User;

const FINANCE_ORION: User = {
  id: 'user-fin-orion',
  email: 'finance.orion@hrms.com',
  role: UserRole.FINANCE,
  isActive: true,
} as User;

const ROSTER: Partial<ProjectFinanceMember>[] = [
  { projectId: ATLAS, userId: FINANCE_ATLAS.id, isPrimary: true },
  { projectId: ORION, userId: FINANCE_ORION.id, isPrimary: true },
];

const claimant = { id: 'user-rahul', role: UserRole.EMPLOYEE, email: 'employee@hrms.com' };
const financeAtlas = { id: FINANCE_ATLAS.id, role: UserRole.FINANCE, email: FINANCE_ATLAS.email };
const financeOrion = { id: FINANCE_ORION.id, role: UserRole.FINANCE, email: FINANCE_ORION.email };
const admin = { id: 'user-admin', role: UserRole.ADMIN, email: 'admin@hrms.com' };

function makeClaim(over: Partial<ExpenseClaim> = {}): ExpenseClaim {
  return {
    id: 'claim-1',
    claimNo: 'EXP-1001',
    raisedById: claimant.id,
    employeeId: 'emp-rahul',
    raisedByName: 'Rahul Verma',
    projectId: ATLAS,
    projectName: 'Atlas',
    title: 'Client visit — Chennai',
    description: null,
    amountPaise: 1_245_050, // ₹12,450.50
    currency: 'INR',
    expenseDate: '2026-08-14',
    payoutMethod: PayoutMethod.BANK_TRANSFER,
    bankAccountHolder: 'Rahul Verma',
    bankName: 'HDFC Bank',
    bankAccountNumber: '502010012345678',
    bankAccountLast4: '5678',
    bankIfsc: 'HDFC0001234',
    status: ExpenseClaimStatus.SUBMITTED,
    approvedAmountPaise: null,
    ...over,
  } as ExpenseClaim;
}

/**
 * Builds the service with in-memory doubles. The finance roster is real
 * (FinanceTeamService over a fake member repo) because the routing rules are
 * exactly what these tests are about — mocking them would test nothing.
 */
async function build(claim: ExpenseClaim) {
  const saved: ExpenseClaim[] = [];
  const events: Partial<ExpenseClaimEvent>[] = [];

  const claimRepo = {
    findOne: jest.fn(async (o: any) => (o?.where?.id === claim.id ? claim : null)),
    find: jest.fn(async () => [claim]),
    save: jest.fn(async (c: ExpenseClaim) => {
      saved.push({ ...c });
      return c;
    }),
    create: jest.fn((c: any) => c),
    createQueryBuilder: jest.fn(() => ({
      select: jest.fn().mockReturnThis(),
      addSelect: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      groupBy: jest.fn().mockReturnThis(),
      getRawMany: jest.fn(async () => []),
    })),
  };

  const memberRepo = {
    find: jest.fn(async (o: any) => {
      const pid = o?.where?.projectId;
      const uid = o?.where?.userId;
      return ROSTER.filter(
        (m) => (!pid || m.projectId === pid) && (!uid || m.userId === uid),
      );
    }),
    count: jest.fn(async (o: any) => {
      const pid = o?.where?.projectId;
      const uid = o?.where?.userId;
      return ROSTER.filter(
        (m) => (!pid || m.projectId === pid) && (!uid || m.userId === uid),
      ).length;
    }),
    findOne: jest.fn(async () => null),
    save: jest.fn(async (m: any) => m),
    create: jest.fn((m: any) => m),
    update: jest.fn(async () => undefined),
    remove: jest.fn(async () => undefined),
  };

  const userRepo = {
    find: jest.fn(async (o: any) => {
      const where = o?.where;
      const all = [FINANCE_ATLAS, FINANCE_ORION];
      if (Array.isArray(where)) {
        const ids = where.map((w: any) => w.id);
        return all.filter((u) => ids.includes(u.id));
      }
      if (where?.role === UserRole.FINANCE) return all;
      return [];
    }),
    findOne: jest.fn(async () => null),
  };

  const eventRepo = {
    save: jest.fn(async (e: any) => {
      events.push(e);
      return e;
    }),
    create: jest.fn((e: any) => e),
    find: jest.fn(async () => events),
  };

  const noop = { findOne: jest.fn(async () => null) };

  const moduleRef = await Test.createTestingModule({
    providers: [
      ExpensesService,
      FinanceTeamService,
      { provide: getRepositoryToken(ExpenseClaim), useValue: claimRepo },
      { provide: getRepositoryToken(ExpenseClaimAttachment), useValue: { find: jest.fn(async () => []), save: jest.fn(async (a: any) => a), create: jest.fn((a: any) => a) } },
      { provide: getRepositoryToken(ExpenseClaimEvent), useValue: eventRepo },
      { provide: getRepositoryToken(ProjectFinanceMember), useValue: memberRepo },
      { provide: getRepositoryToken(Project), useValue: noop },
      { provide: getRepositoryToken(Employee), useValue: noop },
      { provide: getRepositoryToken(User), useValue: userRepo },
      { provide: StorageService, useValue: { uploadFile: jest.fn(), getSignedUrl: jest.fn() } },
      { provide: MailService, useValue: { send: jest.fn(async () => ({ delivered: true })) } },
      {
        provide: NotificationsService,
        useValue: {
          createForUser: jest.fn(async () => undefined),
          sendToDevice: jest.fn(async () => undefined),
          sendToMultiple: jest.fn(async () => undefined),
        },
      },
      { provide: UsersService, useValue: { findOne: jest.fn(async () => null) } },
    ],
  }).compile();

  return {
    expenses: moduleRef.get(ExpensesService),
    finance: moduleRef.get(FinanceTeamService),
    saved,
    events,
  };
}

/* ── Money ── */

describe('expense money conversion', () => {
  it('converts rupees to whole paise', () => {
    expect(toPaise(12450.5)).toBe(1_245_050);
    expect(toPaise(1)).toBe(100);
    expect(toPaise(0.01)).toBe(1);
  });

  it('rounds rather than truncating, so a paise is not lost to float dust', () => {
    // 12450.505 is 12450.504999999999 in binary; truncating gives ₹12,450.50
    // and quietly under-reimburses by a paise on every such claim.
    expect(toPaise(12450.505)).toBe(1_245_051);
    expect(toPaise(0.615)).toBe(62);
  });

  it('round-trips exactly, because paise are integers', () => {
    for (const rupees of [1, 99.99, 12450.5, 1_000_000]) {
      expect(toRupees(toPaise(rupees))).toBeCloseTo(rupees, 2);
    }
  });
});

/* ── Routing: the corresponding project finance team ── */

describe('finance routing', () => {
  it('lets the finance member of the claim’s project decide it', async () => {
    const { finance } = await build(makeClaim());
    await expect(finance.canDecide(financeAtlas, ATLAS)).resolves.toBe(true);
  });

  it('refuses a finance member from a DIFFERENT project', async () => {
    // The core scoping rule: finance sees the money of the projects they own,
    // not every claim in the company.
    const { finance } = await build(makeClaim());
    await expect(finance.canDecide(financeOrion, ATLAS)).resolves.toBe(false);
  });

  it('refuses a non-finance role outright', async () => {
    const { finance } = await build(makeClaim());
    await expect(finance.canDecide(claimant, ATLAS)).resolves.toBe(false);
    await expect(
      finance.canDecide({ id: 'u', role: UserRole.HR }, ATLAS),
    ).resolves.toBe(false);
    await expect(
      finance.canDecide({ id: 'u', role: UserRole.MANAGER }, ATLAS),
    ).resolves.toBe(false);
  });

  it('always lets an admin act, so a stale roster cannot strand a claim', async () => {
    const { finance } = await build(makeClaim());
    await expect(finance.canDecide(admin, ATLAS)).resolves.toBe(true);
  });

  it('falls back to every finance user when a project has no roster', async () => {
    // Otherwise a claim on an unassigned project sits in a queue nobody can see.
    const { finance } = await build(makeClaim({ projectId: GHOST }));
    await expect(finance.canDecide(financeOrion, GHOST)).resolves.toBe(true);
    const { users, routed } = await finance.reviewersFor(GHOST);
    expect(routed).toBe(false);
    expect(users.map((u) => u.id).sort()).toEqual(
      [FINANCE_ATLAS.id, FINANCE_ORION.id].sort(),
    );
  });

  it('reports a rostered project as routed, to just its own team', async () => {
    const { finance } = await build(makeClaim());
    const { users, routed } = await finance.reviewersFor(ATLAS);
    expect(routed).toBe(true);
    expect(users.map((u) => u.id)).toEqual([FINANCE_ATLAS.id]);
  });
});

/* ── Decisions ── */

describe('approving', () => {
  it('approves the full amount when none is given', async () => {
    const { expenses, saved } = await build(makeClaim());
    const out = await expenses.approve('claim-1', {}, financeAtlas);
    expect(out.status).toBe(ExpenseClaimStatus.APPROVED);
    expect(out.approvedAmountPaise).toBe(1_245_050);
    expect(saved).toHaveLength(1);
  });

  it('records a part-approval in paise', async () => {
    const { expenses } = await build(makeClaim());
    const out = await expenses.approve(
      'claim-1',
      { approvedAmount: 10_000, note: 'Per-diem capped at ₹10,000' },
      financeAtlas,
    );
    expect(out.approvedAmountPaise).toBe(1_000_000);
    expect(out.amountPaise).toBe(1_245_050); // the claim itself is untouched
  });

  it('refuses to approve MORE than was claimed', async () => {
    const { expenses } = await build(makeClaim());
    await expect(
      expenses.approve('claim-1', { approvedAmount: 99_999 }, financeAtlas),
    ).rejects.toThrow(BadRequestException);
  });

  it('demands a reason when it cuts the amount', async () => {
    // A silent haircut is the complaint that comes back as "you paid me less
    // and nobody said why".
    const { expenses } = await build(makeClaim());
    await expect(
      expenses.approve('claim-1', { approvedAmount: 5_000 }, financeAtlas),
    ).rejects.toThrow(BadRequestException);
  });

  it('stops a finance member approving their OWN claim', async () => {
    // Self-approval is the oldest hole in any expense system.
    const { expenses } = await build(
      makeClaim({ raisedById: FINANCE_ATLAS.id }),
    );
    await expect(expenses.approve('claim-1', {}, financeAtlas)).rejects.toThrow(
      ForbiddenException,
    );
  });

  it('stops another project’s finance member approving it', async () => {
    const { expenses } = await build(makeClaim());
    await expect(expenses.approve('claim-1', {}, financeOrion)).rejects.toThrow(
      ForbiddenException,
    );
  });

  it('refuses to approve an already-decided claim', async () => {
    const { expenses } = await build(
      makeClaim({ status: ExpenseClaimStatus.REJECTED }),
    );
    await expect(expenses.approve('claim-1', {}, financeAtlas)).rejects.toThrow(
      BadRequestException,
    );
  });
});

describe('rejecting and sending back', () => {
  it('rejects with the reason stored on the claim', async () => {
    const { expenses } = await build(makeClaim());
    const out = await expenses.reject(
      'claim-1',
      { note: 'Bill is illegible' },
      financeAtlas,
    );
    expect(out.status).toBe(ExpenseClaimStatus.REJECTED);
    expect(out.decisionNote).toBe('Bill is illegible');
  });

  it('sends a submitted claim back for evidence', async () => {
    const { expenses } = await build(makeClaim());
    const out = await expenses.requestInfo(
      'claim-1',
      { note: 'Attach the bank statement page' },
      financeAtlas,
    );
    expect(out.status).toBe(ExpenseClaimStatus.INFO_REQUESTED);
  });

  it('will not send back a claim that is already approved', async () => {
    const { expenses } = await build(
      makeClaim({ status: ExpenseClaimStatus.APPROVED }),
    );
    await expect(
      expenses.requestInfo('claim-1', { note: 'x' }, financeAtlas),
    ).rejects.toThrow(BadRequestException);
  });
});

/* ── Payout: the state machine that guards the money ── */

describe('marking paid', () => {
  it('pays an approved claim and keeps the reference', async () => {
    const { expenses } = await build(
      makeClaim({
        status: ExpenseClaimStatus.APPROVED,
        approvedAmountPaise: 1_000_000,
      }),
    );
    const out = await expenses.markPaid(
      'claim-1',
      { paymentReference: 'UTR123456789' },
      financeAtlas,
    );
    expect(out.status).toBe(ExpenseClaimStatus.PAID);
    expect(out.paymentReference).toBe('UTR123456789');
    expect(out.paidAt).toBeInstanceOf(Date);
  });

  it.each([
    ExpenseClaimStatus.SUBMITTED,
    ExpenseClaimStatus.INFO_REQUESTED,
    ExpenseClaimStatus.REJECTED,
    ExpenseClaimStatus.CANCELLED,
  ])('refuses to pay a claim that is %s', async (status) => {
    // Money leaving against no approval is the worst outcome this module can
    // produce, so every non-approved state is refused explicitly.
    const { expenses } = await build(makeClaim({ status }));
    await expect(
      expenses.markPaid('claim-1', { paymentReference: 'UTR1' }, financeAtlas),
    ).rejects.toThrow(BadRequestException);
  });

  it('refuses to pay the same claim twice', async () => {
    const { expenses } = await build(
      makeClaim({
        status: ExpenseClaimStatus.PAID,
        paymentReference: 'UTR-FIRST',
      }),
    );
    await expect(
      expenses.markPaid('claim-1', { paymentReference: 'UTR-SECOND' }, financeAtlas),
    ).rejects.toThrow(BadRequestException);
  });
});

/* ── Bank details ── */

describe('payout details', () => {
  it('are refused before approval', async () => {
    // There is no reason to read someone's account number for a claim nobody
    // has sanctioned.
    const { expenses } = await build(makeClaim());
    await expect(
      expenses.payoutDetails('claim-1', financeAtlas),
    ).rejects.toThrow(BadRequestException);
  });

  it('return the full account number to the project’s finance team, and log the read', async () => {
    const { expenses, events } = await build(
      makeClaim({ status: ExpenseClaimStatus.APPROVED, approvedAmountPaise: 1_000_000 }),
    );
    const details = await expenses.payoutDetails('claim-1', financeAtlas);
    expect(details.accountNumber).toBe('502010012345678');
    expect(details.amount).toBe(10_000); // the APPROVED figure, not the claimed one
    expect(events.some((e) => e.action === 'payout_details_viewed')).toBe(true);
  });

  it('are refused to the claimant themselves', async () => {
    const { expenses } = await build(
      makeClaim({ status: ExpenseClaimStatus.APPROVED }),
    );
    await expect(expenses.payoutDetails('claim-1', claimant)).rejects.toThrow(
      ForbiddenException,
    );
  });
});

/* ── Visibility ── */

describe('reading a claim', () => {
  it('lets the claimant see their own', async () => {
    const { expenses } = await build(makeClaim());
    await expect(expenses.findOne('claim-1', claimant)).resolves.toBeDefined();
  });

  it('lets the project’s finance team see it', async () => {
    const { expenses } = await build(makeClaim());
    await expect(expenses.findOne('claim-1', financeAtlas)).resolves.toBeDefined();
  });

  it('hides it from HR and from the delivery manager', async () => {
    // The claim carries the claimant's bank account; neither role needs it.
    const { expenses } = await build(makeClaim());
    await expect(
      expenses.findOne('claim-1', { id: 'u-hr', role: UserRole.HR }),
    ).rejects.toThrow(ForbiddenException);
    await expect(
      expenses.findOne('claim-1', { id: 'u-mgr', role: UserRole.MANAGER }),
    ).rejects.toThrow(ForbiddenException);
  });

  it('hides it from an unrelated employee', async () => {
    const { expenses } = await build(makeClaim());
    await expect(
      expenses.findOne('claim-1', { id: 'user-priya', role: UserRole.EMPLOYEE }),
    ).rejects.toThrow(ForbiddenException);
  });
});

/* ── Withdrawal ── */

describe('cancelling', () => {
  it('lets the claimant withdraw an undecided claim', async () => {
    const { expenses } = await build(makeClaim());
    const out = await expenses.cancel('claim-1', {}, claimant);
    expect(out.status).toBe(ExpenseClaimStatus.CANCELLED);
  });

  it('stops someone else withdrawing it', async () => {
    const { expenses } = await build(makeClaim());
    await expect(expenses.cancel('claim-1', {}, financeAtlas)).rejects.toThrow(
      ForbiddenException,
    );
  });

  it('will not withdraw a paid claim', async () => {
    const { expenses } = await build(
      makeClaim({ status: ExpenseClaimStatus.PAID }),
    );
    await expect(expenses.cancel('claim-1', {}, claimant)).rejects.toThrow(
      BadRequestException,
    );
  });
});
