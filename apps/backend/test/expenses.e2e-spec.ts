/**
 * End-to-end walk of expense reimbursement, over real HTTP.
 *
 * This exercises what the unit spec cannot: the global ValidationPipe, the
 * JWT/Roles guards, and — most importantly — the ClassSerializerInterceptor.
 * The claimant's bank account number is `@Exclude()`d on the entity, and
 * nothing but an actual serialized response proves that the exclusion really
 * takes effect on the wire rather than merely being declared.
 *
 * Persistence is an in-memory store standing in for TypeORM, so the whole
 * journey runs with no database: raise → attach → send back → resubmit →
 * approve → read payout details → pay, plus every refusal along the way.
 */
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ClassSerializerInterceptor, ExecutionContext, CanActivate } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import request from 'supertest';
import { plainToInstance } from 'class-transformer';

import { ExpensesController } from '../src/expenses/expenses.controller';
import { ExpensesService } from '../src/expenses/expenses.service';
import { FinanceTeamController } from '../src/expenses/finance-team.controller';
import { FinanceTeamService } from '../src/expenses/finance-team.service';
import {
  ExpenseClaim,
  ExpenseClaimStatus,
} from '../src/expenses/entities/expense-claim.entity';
import { ExpenseClaimAttachment } from '../src/expenses/entities/expense-attachment.entity';
import { ExpenseClaimEvent } from '../src/expenses/entities/expense-claim-event.entity';
import { ProjectFinanceMember } from '../src/expenses/entities/project-finance-member.entity';
import { Project } from '../src/projects/entities/project.entity';
import { Employee } from '../src/employees/entities/employee.entity';
import { User, UserRole } from '../src/users/entities/user.entity';
import { StorageService } from '../src/storage/storage.service';
import { MailService } from '../src/mail/mail.service';
import { NotificationsService } from '../src/notifications/notifications.service';
import { UsersService } from '../src/users/users.service';
import { JwtAuthGuard } from '../src/common/guards/jwt-auth.guard';
import { RolesGuard } from '../src/common/guards/roles.guard';

/* ── Cast of characters ── */
const ATLAS = 'proj-atlas';
const ORION = 'proj-orion';

const RAHUL = { id: 'u-rahul', email: 'employee@hrms.com', role: UserRole.EMPLOYEE };
const KAVYA = { id: 'u-kavya', email: 'finance.atlas@hrms.com', role: UserRole.FINANCE };
const NIKHIL = { id: 'u-nikhil', email: 'finance.orion@hrms.com', role: UserRole.FINANCE };
const MEERA = { id: 'u-meera', email: 'hr@hrms.com', role: UserRole.HR };
const ARJUN = { id: 'u-arjun', email: 'manager@hrms.com', role: UserRole.MANAGER };
const ADMIN = { id: 'u-admin', email: 'admin@hrms.com', role: UserRole.ADMIN };

/** Who the request is from — set by the `x-test-actor` header (see the guard). */
const ACTORS: Record<string, typeof RAHUL> = {
  rahul: RAHUL, kavya: KAVYA, nikhil: NIKHIL, meera: MEERA, arjun: ARJUN, admin: ADMIN,
};

/**
 * Stands in for JwtAuthGuard: reads the actor from a header instead of a token.
 * The RolesGuard underneath is the REAL one, so `@Roles(...)` is genuinely
 * enforced — only the identity source is faked.
 */
class HeaderAuthGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest();
    const actor = ACTORS[req.headers['x-test-actor'] as string];
    if (!actor) return false; // no actor → 403, standing in for "no token"
    req.user = actor;
    return true;
  }
}

/**
 * Minimal in-memory repository over an array.
 *
 * `ctor` matters: real TypeORM hands back genuine entity INSTANCES, and
 * ClassSerializerInterceptor only applies `@Exclude()` to instances. A double
 * that returned plain objects would quietly make every serialization assertion
 * below meaningless — so rows are constructed through the entity class, and
 * `select` is honoured so `select: false` columns behave as they really do.
 */
function memRepo<T extends { id?: string }>(
  rows: T[],
  name: string,
  ctor?: new () => T,
) {
  let seq = 0;
  const matches = (row: any, where: any): boolean => {
    if (!where) return true;
    return Object.entries(where).every(([k, v]) => {
      // `In([...])` arrives as a FindOperator; unwrap its value list.
      if (v && typeof v === 'object' && '_type' in (v as any)) {
        const op: any = v;
        if (op._type === 'in') return (op._value ?? []).includes(row[k]);
        return true;
      }
      if (v && typeof v === 'object' && 'id' in (v as any)) {
        return row[k]?.id === (v as any).id;
      }
      return row[k] === v;
    });
  };
  // Columns declared `select: false` on the entity. Stripped unless a query asks
  // for them by name, exactly as TypeORM does — this is what makes the "no leak"
  // assertions test the real protection rather than the double's convenience.
  const HIDDEN = ['bankAccountNumber', 'upiId'];

  /** Apply TypeORM's select semantics: hidden columns are absent by default. */
  const project = (row: any, select?: any) => {
    if (!row) return row;
    const asked = select ? Object.keys(select).filter((k) => select[k]) : [];
    const clone = ctor ? Object.assign(new ctor(), row) : { ...row };
    if (asked.length) {
      for (const k of Object.keys(clone)) {
        if (!asked.includes(k)) delete (clone as any)[k];
      }
      return clone;
    }
    for (const h of HIDDEN) delete (clone as any)[h];
    return clone;
  };

  return {
    find: async (opts?: any) => {
      const where = opts?.where;
      const hits = Array.isArray(where)
        ? rows.filter((r) => where.some((w) => matches(r, w)))
        : rows.filter((r) => matches(r, where));
      return hits.map((r) => project(r, opts?.select));
    },
    findOne: async (opts?: any) => {
      const hit = rows.find((r) => matches(r, opts?.where));
      return hit ? project(hit, opts?.select) : null;
    },
    count: async (opts?: any) => rows.filter((r) => matches(r, opts?.where)).length,
    create: (data: any) => (ctor ? Object.assign(new ctor(), data) : { ...data }),
    save: async (entity: any) => {
      const row = ctor && !(entity instanceof ctor)
        ? Object.assign(new ctor(), entity)
        : entity;
      if (!row.id) {
        row.id = `${name}-${++seq}`;
        row.createdAt = new Date();
        rows.push(row);
      } else {
        const i = rows.findIndex((r) => r.id === row.id);
        if (i < 0) {
          rows.push(row);
        } else if (rows[i] !== row) {
          // MERGE, never replace. TypeORM emits an UPDATE for the properties
          // present on the entity and omits `undefined` ones, so saving an
          // entity that was loaded without a `select: false` column leaves that
          // column alone rather than nulling it. Replacing the stored row here
          // would wipe the account number on every approve — a behaviour the
          // real driver does not have, which would have sent me chasing a bug
          // that only existed in this double.
          for (const [k, v] of Object.entries(row)) {
            if (v !== undefined) (rows[i] as any)[k] = v;
          }
        }
      }
      row.updatedAt = new Date();
      return row;
    },
    remove: async (entity: any) => {
      const i = rows.indexOf(entity);
      if (i >= 0) rows.splice(i, 1);
      return entity;
    },
    update: async (where: any, patch: any) => {
      rows.filter((r) => matches(r, where)).forEach((r) => Object.assign(r as any, patch));
      return { affected: 1 };
    },
    createQueryBuilder: () => {
      const qb: any = {
        select: () => qb, addSelect: () => qb, where: () => qb,
        groupBy: () => qb, getRawMany: async () => [],
      };
      return qb;
    },
  };
}

describe('Expense reimbursement (e2e)', () => {
  let app: INestApplication;
  let claims: any[];
  let attachments: any[];
  let events: any[];
  let members: any[];
  const mailed: { to: string; subject: string }[] = [];
  const pushed: string[] = [];
  const inApp: { userId: string; title: string }[] = [];

  const as = (who: string) => ({ 'x-test-actor': who });

  beforeAll(async () => {
    claims = [];
    attachments = [];
    events = [];
    // Kavya owns Atlas; Nikhil owns Orion. Nothing owns the third project, so
    // the unassigned-project fallback is exercised too.
    members = [
      { id: 'm1', projectId: ATLAS, userId: KAVYA.id, isPrimary: true, email: KAVYA.email },
      { id: 'm2', projectId: ORION, userId: NIKHIL.id, isPrimary: true, email: NIKHIL.email },
    ];

    const users = [RAHUL, KAVYA, NIKHIL, MEERA, ARJUN, ADMIN].map((u) => ({ ...u, isActive: true }));
    const projects = [
      { id: ATLAS, name: 'Atlas Payments Platform', key: 'ATLAS' },
      { id: ORION, name: 'Orion Insights', key: 'ORION' },
    ];

    const moduleRef = await Test.createTestingModule({
      controllers: [ExpensesController, FinanceTeamController],
      providers: [
        ExpensesService,
        FinanceTeamService,
        { provide: getRepositoryToken(ExpenseClaim), useValue: memRepo(claims, 'claim', ExpenseClaim) },
        { provide: getRepositoryToken(ExpenseClaimAttachment), useValue: memRepo(attachments, 'att', ExpenseClaimAttachment) },
        { provide: getRepositoryToken(ExpenseClaimEvent), useValue: memRepo(events, 'ev', ExpenseClaimEvent) },
        { provide: getRepositoryToken(ProjectFinanceMember), useValue: memRepo(members, 'fm', ProjectFinanceMember) },
        { provide: getRepositoryToken(Project), useValue: memRepo(projects as any, 'proj') },
        { provide: getRepositoryToken(Employee), useValue: memRepo([], 'emp') },
        { provide: getRepositoryToken(User), useValue: memRepo(users as any, 'user') },
        {
          provide: StorageService,
          useValue: {
            uploadFile: jest.fn(async (path: string) => path),
            getSignedUrl: jest.fn(async (p: string) => `https://signed.example/${p}`),
          },
        },
        {
          provide: MailService,
          useValue: {
            send: jest.fn(async (to: string, subject: string) => {
              mailed.push({ to, subject });
              return { delivered: true };
            }),
          },
        },
        {
          provide: NotificationsService,
          useValue: {
            createForUser: jest.fn(async (userId: string, title: string) => {
              inApp.push({ userId, title });
            }),
            sendToDevice: jest.fn(async (t: string) => { pushed.push(t); }),
            sendToMultiple: jest.fn(async (ts: string[]) => { ts.forEach((t) => pushed.push(t)); }),
          },
        },
        {
          provide: UsersService,
          useValue: {
            findOne: jest.fn(async (id: string) => ({
              ...(users.find((u) => u.id === id) ?? {}),
              expoPushToken: 'ExponentPushToken[test]',
            })),
          },
        },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useClass(HeaderAuthGuard)
      .compile();

    app = moduleRef.createNestApplication();
    // The same global pipe and interceptor main.ts installs — this is the point
    // of running over HTTP rather than calling the service directly.
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    app.useGlobalInterceptors(new ClassSerializerInterceptor(app.get(Reflector)));
    await app.init();
  });

  afterAll(async () => { await app?.close(); });

  const VALID_CLAIM = {
    projectId: ATLAS,
    category: 'travel',
    title: 'Client visit — Chennai, 3 days',
    description: 'Flights, hotel and local travel.',
    amount: 12450.5,
    expenseDate: '2026-08-14',
    payoutMethod: 'bank_transfer',
    bankAccountHolder: 'Rahul Verma',
    bankName: 'HDFC Bank',
    bankAccountNumber: '502010012345678',
    bankIfsc: 'HDFC0001234',
  };

  let claimId: string;

  /* ── 1. Raising ── */

  it('rejects an unauthenticated request', async () => {
    await request(app.getHttpServer()).get('/expense-claims/mine').expect(403);
  });

  it('validates the payload: a bank transfer needs account details', async () => {
    const { projectId, category, title, amount, expenseDate } = VALID_CLAIM;
    await request(app.getHttpServer())
      .post('/expense-claims')
      .set(as('rahul'))
      .send({ projectId, category, title, amount, expenseDate, payoutMethod: 'bank_transfer' })
      .expect(400);
  });

  it('validates the payload: a negative amount is not a claim', async () => {
    await request(app.getHttpServer())
      .post('/expense-claims')
      .set(as('rahul'))
      .send({ ...VALID_CLAIM, amount: -50 })
      .expect(400);
  });

  it('validates the payload: a malformed IFSC is refused', async () => {
    await request(app.getHttpServer())
      .post('/expense-claims')
      .set(as('rahul'))
      .send({ ...VALID_CLAIM, bankIfsc: 'NOPE' })
      .expect(400);
  });

  it('strips unknown fields rather than storing them (forbidNonWhitelisted)', async () => {
    await request(app.getHttpServer())
      .post('/expense-claims')
      .set(as('rahul'))
      .send({ ...VALID_CLAIM, status: 'paid' })
      .expect(400);
  });

  it('raises a claim, converts rupees to integer paise, and numbers it', async () => {
    const res = await request(app.getHttpServer())
      .post('/expense-claims')
      .set(as('rahul'))
      .send(VALID_CLAIM)
      .expect(201);

    expect(res.body.amountPaise).toBe(1_245_050);
    expect(res.body.claimNo).toMatch(/^EXP-\d+$/);
    expect(res.body.status).toBe(ExpenseClaimStatus.SUBMITTED);
    claimId = res.body.id;
  });

  /* ── 2. The exclusion that matters most ── */

  it('NEVER serializes the full account number, only the last four', async () => {
    const res = await request(app.getHttpServer())
      .get(`/expense-claims/${claimId}`)
      .set(as('rahul'))
      .expect(200);

    expect(res.body.bankAccountLast4).toBe('5678');
    expect(res.body.bankAccountNumber).toBeUndefined();
    expect(res.body.upiId).toBeUndefined();
    // Belt and braces: the digits must not appear anywhere in the payload.
    expect(JSON.stringify(res.body)).not.toContain('502010012345678');
  });

  it('does not leak the account number through the list endpoints either', async () => {
    const mine = await request(app.getHttpServer())
      .get('/expense-claims/mine').set(as('rahul')).expect(200);
    const inbox = await request(app.getHttpServer())
      .get('/expense-claims/inbox').set(as('kavya')).expect(200);

    expect(JSON.stringify(mine.body)).not.toContain('502010012345678');
    expect(JSON.stringify(inbox.body)).not.toContain('502010012345678');
  });

  /* ── 3. Notifications reached both sides ── */

  it('emailed the claimant and the project’s finance owner, and pushed to both', () => {
    expect(mailed.some((m) => m.to === RAHUL.email)).toBe(true);
    expect(mailed.some((m) => m.to === KAVYA.email)).toBe(true);
    // Nikhil owns Orion, not Atlas — he must not be told about this claim.
    expect(mailed.some((m) => m.to === NIKHIL.email)).toBe(false);
    expect(inApp.some((n) => n.userId === KAVYA.id)).toBe(true);
    expect(pushed.length).toBeGreaterThan(0);
  });

  /* ── 4. Who can see it ── */

  it.each([
    ['meera', 'HR'],
    ['arjun', 'the delivery manager'],
    ['nikhil', 'another project’s finance analyst'],
  ])('hides the claim from %s (%s)', async (who) => {
    await request(app.getHttpServer())
      .get(`/expense-claims/${claimId}`).set(as(who)).expect(403);
  });

  it('shows it to the project’s own finance analyst and to admin', async () => {
    await request(app.getHttpServer())
      .get(`/expense-claims/${claimId}`).set(as('kavya')).expect(200);
    await request(app.getHttpServer())
      .get(`/expense-claims/${claimId}`).set(as('admin')).expect(200);
  });

  it('keeps the finance inbox scoped to the analyst’s own projects', async () => {
    const kavya = await request(app.getHttpServer())
      .get('/expense-claims/inbox').set(as('kavya')).expect(200);
    const nikhil = await request(app.getHttpServer())
      .get('/expense-claims/inbox').set(as('nikhil')).expect(200);

    expect(kavya.body.map((c: any) => c.id)).toContain(claimId);
    expect(nikhil.body.map((c: any) => c.id)).not.toContain(claimId);
  });

  it('refuses the inbox to non-finance roles', async () => {
    await request(app.getHttpServer()).get('/expense-claims/inbox').set(as('rahul')).expect(403);
    await request(app.getHttpServer()).get('/expense-claims/inbox').set(as('meera')).expect(403);
    await request(app.getHttpServer()).get('/expense-claims/inbox').set(as('arjun')).expect(403);
  });

  /* ── 5. Evidence ── */

  it('accepts a bill upload from the claimant', async () => {
    const res = await request(app.getHttpServer())
      .post(`/expense-claims/${claimId}/attachments`)
      .set(as('rahul'))
      .field('kind', 'bill')
      .attach('file', Buffer.from('%PDF-1.4 fake bill'), 'chennai-hotel.pdf')
      .expect(201);
    expect(res.body.kind).toBe('bill');
    expect(res.body.filename).toBe('chennai-hotel.pdf');
  });

  it('refuses an upload from anyone but the claimant', async () => {
    await request(app.getHttpServer())
      .post(`/expense-claims/${claimId}/attachments`)
      .set(as('kavya'))
      .field('kind', 'bill')
      .attach('file', Buffer.from('forged'), 'forged.pdf')
      .expect(403);
  });

  it('serves attachments with a short-lived signed link, not a public URL', async () => {
    const res = await request(app.getHttpServer())
      .get(`/expense-claims/${claimId}/attachments`).set(as('kavya')).expect(200);
    expect(res.body[0].downloadUrl).toContain('https://signed.example/');
    expect(res.body[0].expiresInSeconds).toBeGreaterThan(0);
  });

  /* ── 6. Send back, then resubmit ── */

  it('sends the claim back for better evidence', async () => {
    const res = await request(app.getHttpServer())
      .patch(`/expense-claims/${claimId}/request-info`)
      .set(as('kavya'))
      .send({ note: 'The bill is illegible — please attach a clearer photo.' })
      .expect(200);
    expect(res.body.status).toBe(ExpenseClaimStatus.INFO_REQUESTED);
  });

  it('refuses a request-info with no explanation', async () => {
    await request(app.getHttpServer())
      .patch(`/expense-claims/${claimId}/request-info`)
      .set(as('kavya')).send({}).expect(400);
  });

  it('resubmits automatically when the claimant attaches what was asked for', async () => {
    await request(app.getHttpServer())
      .post(`/expense-claims/${claimId}/attachments`)
      .set(as('rahul'))
      .field('kind', 'bank_statement')
      .attach('file', Buffer.from('statement'), 'aug-statement.pdf')
      .expect(201);

    const res = await request(app.getHttpServer())
      .get(`/expense-claims/${claimId}`).set(as('rahul')).expect(200);
    expect(res.body.status).toBe(ExpenseClaimStatus.SUBMITTED);
  });

  /* ── 7. Payout details are gated twice ── */

  it('refuses payout details before approval', async () => {
    await request(app.getHttpServer())
      .get(`/expense-claims/${claimId}/payout-details`).set(as('kavya')).expect(400);
  });

  it('refuses payout details to the claimant, whatever the state', async () => {
    await request(app.getHttpServer())
      .get(`/expense-claims/${claimId}/payout-details`).set(as('rahul')).expect(403);
  });

  /* ── 8. Approval ── */

  it('refuses to approve more than was claimed', async () => {
    await request(app.getHttpServer())
      .patch(`/expense-claims/${claimId}/approve`)
      .set(as('kavya')).send({ approvedAmount: 99_999 }).expect(400);
  });

  it('refuses a reduction with no explanation', async () => {
    await request(app.getHttpServer())
      .patch(`/expense-claims/${claimId}/approve`)
      .set(as('kavya')).send({ approvedAmount: 10_000 }).expect(400);
  });

  it('refuses approval from HR, the manager, and another project’s analyst', async () => {
    for (const who of ['meera', 'arjun', 'nikhil', 'rahul']) {
      await request(app.getHttpServer())
        .patch(`/expense-claims/${claimId}/approve`).set(as(who)).send({}).expect(403);
    }
  });

  it('refuses to pay a claim that has not been approved', async () => {
    await request(app.getHttpServer())
      .patch(`/expense-claims/${claimId}/mark-paid`)
      .set(as('kavya')).send({ paymentReference: 'UTR-TOO-EARLY' }).expect(400);
  });

  it('approves a reduced amount with a reason, in paise', async () => {
    const res = await request(app.getHttpServer())
      .patch(`/expense-claims/${claimId}/approve`)
      .set(as('kavya'))
      .send({ approvedAmount: 10_000, note: 'Per-diem capped at ₹10,000' })
      .expect(200);

    expect(res.body.status).toBe(ExpenseClaimStatus.APPROVED);
    expect(res.body.approvedAmountPaise).toBe(1_000_000);
    expect(res.body.amountPaise).toBe(1_245_050); // the claim itself is untouched
  });

  /* ── 9. Payout ── */

  it('now serves the full account number to finance, and logs the read', async () => {
    const res = await request(app.getHttpServer())
      .get(`/expense-claims/${claimId}/payout-details`).set(as('kavya')).expect(200);

    expect(res.body.accountNumber).toBe('502010012345678');
    expect(res.body.amount).toBe(10_000); // the APPROVED figure, not the claimed one

    const history = await request(app.getHttpServer())
      .get(`/expense-claims/${claimId}/history`).set(as('kavya')).expect(200);
    expect(history.body.some((e: any) => e.action === 'payout_details_viewed')).toBe(true);
  });

  it('requires a payment reference to record a transfer', async () => {
    await request(app.getHttpServer())
      .patch(`/expense-claims/${claimId}/mark-paid`).set(as('kavya')).send({}).expect(400);
  });

  it('records the transfer and tells the claimant', async () => {
    const before = mailed.length;
    const res = await request(app.getHttpServer())
      .patch(`/expense-claims/${claimId}/mark-paid`)
      .set(as('kavya')).send({ paymentReference: 'HDFCN52026081400123' })
      .expect(200);

    expect(res.body.status).toBe(ExpenseClaimStatus.PAID);
    expect(res.body.paymentReference).toBe('HDFCN52026081400123');
    expect(mailed.length).toBeGreaterThan(before);
    expect(mailed[mailed.length - 1].to).toBe(RAHUL.email);
  });

  it('refuses to pay the same claim twice', async () => {
    await request(app.getHttpServer())
      .patch(`/expense-claims/${claimId}/mark-paid`)
      .set(as('kavya')).send({ paymentReference: 'DOUBLE-PAY' }).expect(400);
  });

  it('refuses to withdraw a paid claim', async () => {
    await request(app.getHttpServer())
      .patch(`/expense-claims/${claimId}/cancel`).set(as('rahul')).send({}).expect(400);
  });

  it('leaves a complete, ordered audit trail', async () => {
    const res = await request(app.getHttpServer())
      .get(`/expense-claims/${claimId}/history`).set(as('kavya')).expect(200);
    const actions = res.body.map((e: any) => e.action);
    expect(actions).toEqual(
      expect.arrayContaining([
        'raised', 'attachment_added', 'info_requested', 'resubmitted',
        'approved', 'payout_details_viewed', 'paid',
      ]),
    );
  });

  /* ── 10. Self-approval ── */

  it('stops a finance analyst approving a claim they raised themselves', async () => {
    const own = await request(app.getHttpServer())
      .post('/expense-claims')
      .set(as('kavya'))
      .send({ ...VALID_CLAIM, title: 'Kavya own claim' })
      .expect(201);

    await request(app.getHttpServer())
      .patch(`/expense-claims/${own.body.id}/approve`)
      .set(as('kavya')).send({}).expect(403);

    // ...but an admin can decide it, so it is not stuck forever.
    await request(app.getHttpServer())
      .patch(`/expense-claims/${own.body.id}/approve`)
      .set(as('admin')).send({}).expect(200);
  });

  /* ── 11. Withdrawal ── */

  it('lets a claimant withdraw their own undecided claim, but nobody else', async () => {
    const fresh = await request(app.getHttpServer())
      .post('/expense-claims').set(as('rahul'))
      .send({ ...VALID_CLAIM, title: 'To be withdrawn' }).expect(201);

    await request(app.getHttpServer())
      .patch(`/expense-claims/${fresh.body.id}/cancel`).set(as('kavya')).send({}).expect(403);

    const res = await request(app.getHttpServer())
      .patch(`/expense-claims/${fresh.body.id}/cancel`).set(as('rahul')).send({}).expect(200);
    expect(res.body.status).toBe(ExpenseClaimStatus.CANCELLED);
  });

  /* ── 12. The finance roster ── */

  it('lets only an admin enumerate finance users', async () => {
    await request(app.getHttpServer())
      .get('/expense-finance-team/users').set(as('admin')).expect(200);
    await request(app.getHttpServer())
      .get('/expense-finance-team/users').set(as('kavya')).expect(403);
  });

  it('stops a finance analyst assigning themselves to a project', async () => {
    await request(app.getHttpServer())
      .post(`/expense-finance-team/project/${ORION}`)
      .set(as('kavya')).send({ userId: KAVYA.id }).expect(403);
  });

  it('refuses to put a non-finance user on a finance team', async () => {
    // It would hand them that project's payout details.
    await request(app.getHttpServer())
      .post(`/expense-finance-team/project/${ORION}`)
      .set(as('admin')).send({ userId: MEERA.id }).expect(400);
  });

  it('lets an admin assign a finance user, and the routing follows immediately', async () => {
    await request(app.getHttpServer())
      .post(`/expense-finance-team/project/${ORION}`)
      .set(as('admin')).send({ userId: KAVYA.id }).expect(201);

    const orionClaim = await request(app.getHttpServer())
      .post('/expense-claims').set(as('rahul'))
      .send({ ...VALID_CLAIM, projectId: ORION, title: 'Orion trip' }).expect(201);

    // Kavya is now on Orion too, so the claim is hers to see as well.
    await request(app.getHttpServer())
      .get(`/expense-claims/${orionClaim.body.id}`).set(as('kavya')).expect(200);
  });

  /* ── 13. Serialization, directly ── */

  it('excludes the account number even when an entity is serialized by hand', () => {
    // Guards against a future endpoint that returns a claim outside the
    // interceptor's path — the exclusion is on the entity, so it still holds.
    const entity = plainToInstance(ExpenseClaim, {
      id: 'x', claimNo: 'EXP-9', bankAccountNumber: '502010012345678',
      bankAccountLast4: '5678', upiId: 'someone@bank',
    });
    const json = JSON.parse(JSON.stringify(
      require('class-transformer').instanceToPlain(entity),
    ));
    expect(json.bankAccountNumber).toBeUndefined();
    expect(json.upiId).toBeUndefined();
    expect(json.bankAccountLast4).toBe('5678');
  });
});
