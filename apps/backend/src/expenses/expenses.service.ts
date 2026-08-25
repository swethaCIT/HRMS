import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import {
  ExpenseClaim,
  ExpenseClaimStatus,
  PayoutMethod,
} from './entities/expense-claim.entity';
import {
  ExpenseClaimAttachment,
  ExpenseAttachmentKind,
} from './entities/expense-attachment.entity';
import {
  ExpenseClaimEvent,
  ExpenseEventAction,
} from './entities/expense-claim-event.entity';
import { CreateExpenseClaimDto } from './dto/create-expense-claim.dto';
import {
  ApproveExpenseClaimDto,
  CancelExpenseClaimDto,
  MarkPaidDto,
  RejectExpenseClaimDto,
  RequestInfoDto,
} from './dto/decide-expense-claim.dto';
import { FinanceTeamService } from './finance-team.service';
import { Project } from '../projects/entities/project.entity';
import { Employee } from '../employees/entities/employee.entity';
import { User, UserRole } from '../users/entities/user.entity';
import { StorageService } from '../storage/storage.service';
import { MailService } from '../mail/mail.service';
import { NotificationsService } from '../notifications/notifications.service';
import { NotificationType } from '../notifications/entities/notification.entity';
import { UsersService } from '../users/users.service';
import { clampPaging } from '../common/utils/pagination';

/** The actor as the controller knows them, straight off the JWT. */
export interface ExpenseActor {
  id: string;
  role?: UserRole | string;
  email?: string;
}

/**
 * Rupees → whole paise.
 *
 * `Math.round` rather than a truncation: 12450.505 arriving as a float is
 * 12450.504999999999 in binary, and truncating turns a legitimate ₹12,450.51
 * claim into ₹12,450.50. Losing a paise per claim is the kind of drift that
 * only shows up when finance reconciles a month of them against the bank.
 */
export const toPaise = (rupees: number): number => Math.round(rupees * 100);

/** Paise → rupees, for the API surface. Exact: paise are integers. */
export const toRupees = (paise: number): number => paise / 100;

/** Statuses a claim can still be acted on from. */
const OPEN_STATUSES = [
  ExpenseClaimStatus.SUBMITTED,
  ExpenseClaimStatus.INFO_REQUESTED,
];

/** How long a bill/statement download link stays valid. */
const LINK_TTL_SECONDS = 900;

@Injectable()
export class ExpensesService {
  private readonly logger = new Logger(ExpensesService.name);

  constructor(
    @InjectRepository(ExpenseClaim)
    private readonly claimRepo: Repository<ExpenseClaim>,
    @InjectRepository(ExpenseClaimAttachment)
    private readonly attachmentRepo: Repository<ExpenseClaimAttachment>,
    @InjectRepository(ExpenseClaimEvent)
    private readonly eventRepo: Repository<ExpenseClaimEvent>,
    @InjectRepository(Project)
    private readonly projectRepo: Repository<Project>,
    @InjectRepository(Employee)
    private readonly employeeRepo: Repository<Employee>,
    private readonly financeTeam: FinanceTeamService,
    private readonly storage: StorageService,
    private readonly mail: MailService,
    private readonly notifications: NotificationsService,
    private readonly users: UsersService,
  ) {}

  /* ────────────────────────── raising ────────────────────────── */

  /**
   * Next display code, derived from the highest existing number rather than
   * `COUNT(*)`. The ticket module learned this the hard way: counting collides
   * with seeded rows that are not the highest number, and goes backwards after
   * any delete onto a code that already exists — and `claimNo` is UNIQUE, so
   * both surface as a 500 that blocks claim creation outright.
   */
  private async nextClaimNo(): Promise<string> {
    const rows = await this.claimRepo.find({ select: { claimNo: true } });
    const highest = rows.reduce((max, r) => {
      const n = parseInt(String(r.claimNo).replace(/^\D+/, ''), 10);
      return Number.isFinite(n) && n > max ? n : max;
    }, 1000);
    return `EXP-${highest + 1}`;
  }

  async create(
    dto: CreateExpenseClaimDto,
    actor: ExpenseActor,
  ): Promise<ExpenseClaim> {
    const project = await this.projectRepo.findOne({
      where: { id: dto.projectId },
    });
    if (!project) throw new NotFoundException('Project not found');

    const employee = await this.employeeRepo
      .findOne({ where: { user: { id: actor.id } } })
      .catch(() => null);

    const bankTransfer = dto.payoutMethod === PayoutMethod.BANK_TRANSFER;
    const accountNumber = bankTransfer ? (dto.bankAccountNumber ?? null) : null;

    const claim = await this.claimRepo.save(
      this.claimRepo.create({
        claimNo: await this.nextClaimNo(),
        raisedById: actor.id,
        employeeId: employee?.id ?? null,
        raisedByName: employee
          ? `${employee.firstName} ${employee.lastName}`.trim()
          : (actor.email ?? null),
        projectId: project.id,
        projectName: project.name,
        category: dto.category,
        title: dto.title,
        description: dto.description ?? null,
        amountPaise: toPaise(dto.amount),
        currency: (dto.currency ?? 'INR').toUpperCase(),
        expenseDate: dto.expenseDate.slice(0, 10),
        payoutMethod: dto.payoutMethod,
        bankAccountHolder: bankTransfer ? (dto.bankAccountHolder ?? null) : null,
        bankName: bankTransfer ? (dto.bankName ?? null) : null,
        bankAccountNumber: accountNumber,
        bankAccountLast4: accountNumber ? accountNumber.slice(-4) : null,
        bankIfsc: bankTransfer ? (dto.bankIfsc?.toUpperCase() ?? null) : null,
        bankBranch: bankTransfer ? (dto.bankBranch ?? null) : null,
        upiId: bankTransfer ? null : (dto.upiId ?? null),
        status: ExpenseClaimStatus.SUBMITTED,
      }),
    );

    await this.record(claim, ExpenseEventAction.RAISED, actor, {
      toStatus: ExpenseClaimStatus.SUBMITTED,
      note: `Claimed ${this.money(claim.amountPaise, claim.currency)} for ${claim.title}`,
    });

    // Not awaited: notifying the claimant plus every finance reviewer means
    // several SMTP round trips, and a slow mail server must not hold up the
    // response to someone who has already successfully filed their claim. The
    // same trade the ticket and leave flows make.
    void this.notifyRaised(claim);
    return claim;
  }

  /* ─────────────────────── attachments ─────────────────────── */

  /**
   * Attach a bill or bank statement.
   *
   * Uploading is restricted to the claimant and to an open claim: a bill added
   * after approval changes the evidence behind a decision that has already been
   * made, and one added after payout changes the record of a completed
   * transfer. Both belong to a fresh claim, not this one.
   *
   * Adding a file to a claim finance sent back also RESUBMITS it — that is what
   * a claimant means by attaching the legible bill they were asked for, and
   * leaving it in INFO_REQUESTED would park it silently outside finance's
   * pending queue.
   */
  async addAttachment(
    claimId: string,
    file: Express.Multer.File,
    kind: ExpenseAttachmentKind,
    actor: ExpenseActor,
  ): Promise<ExpenseClaimAttachment> {
    if (!file?.buffer?.length) {
      throw new BadRequestException('No file was uploaded.');
    }
    const claim = await this.mustFind(claimId);
    if (claim.raisedById !== actor.id) {
      throw new ForbiddenException(
        'You can only attach files to a claim you raised.',
      );
    }
    if (!OPEN_STATUSES.includes(claim.status)) {
      throw new BadRequestException(
        `This claim is ${claim.status} — attachments can only be added while it is under review.`,
      );
    }

    // Namespaced by claim, timestamped so re-uploading the same filename does
    // not overwrite the earlier evidence.
    const storagePath = await this.storage.uploadFile(
      `expense-claims/${claim.id}/${Date.now()}-${file.originalname}`,
      file.buffer,
      file.mimetype,
    );

    const saved = await this.attachmentRepo.save(
      this.attachmentRepo.create({
        claimId: claim.id,
        kind,
        storagePath,
        filename: file.originalname,
        mimeType: file.mimetype ?? null,
        sizeBytes: file.size ?? file.buffer.length,
        uploadedById: actor.id,
      }),
    );

    await this.record(claim, ExpenseEventAction.ATTACHMENT_ADDED, actor, {
      note: `${kind} — ${file.originalname}`,
    });

    if (claim.status === ExpenseClaimStatus.INFO_REQUESTED) {
      const from = claim.status;
      claim.status = ExpenseClaimStatus.SUBMITTED;
      await this.claimRepo.save(claim);
      await this.record(claim, ExpenseEventAction.RESUBMITTED, actor, {
        fromStatus: from,
        toStatus: ExpenseClaimStatus.SUBMITTED,
        note: `Resubmitted with ${file.originalname}`,
      });
      void this.notifyReviewers(
        claim,
        `Claim ${claim.claimNo} resubmitted`,
        `${claim.raisedByName ?? 'A claimant'} resubmitted ${claim.claimNo} — "${claim.title}" (${this.money(claim.amountPaise, claim.currency)}) with new evidence. It is back in your pending queue.`,
      );
    }

    return saved;
  }

  /** Attachments with short-lived signed links. Access mirrors `findOne`. */
  async attachments(
    claimId: string,
    actor: ExpenseActor,
  ): Promise<
    (ExpenseClaimAttachment & { downloadUrl: string | null; expiresInSeconds: number })[]
  > {
    const claim = await this.mustFind(claimId);
    await this.assertCanView(claim, actor);
    const rows = await this.attachmentRepo.find({
      where: { claimId },
      order: { createdAt: 'ASC' },
    });
    return Promise.all(
      rows.map(async (a) => ({
        ...a,
        downloadUrl: await this.storage
          .getSignedUrl(a.storagePath, LINK_TTL_SECONDS)
          .catch(() => null),
        expiresInSeconds: LINK_TTL_SECONDS,
      })),
    );
  }

  /* ───────────────────────── reading ───────────────────────── */

  async findMine(actor: ExpenseActor): Promise<ExpenseClaim[]> {
    return this.claimRepo.find({
      where: { raisedById: actor.id },
      order: { createdAt: 'DESC' },
    });
  }

  /**
   * The finance inbox: claims on the projects this finance user owns.
   *
   * Admin sees everything, because admin is the escape hatch when a roster is
   * wrong. A finance user with no assigned project sees the unrouted claims —
   * those on projects with no roster at all — rather than an empty screen,
   * which is the read side of the `reviewersFor` fallback.
   */
  async inbox(
    actor: ExpenseActor,
    status?: ExpenseClaimStatus,
    limit?: number,
    offset?: number,
  ): Promise<ExpenseClaim[]> {
    const { take, skip } = clampPaging(limit, offset);
    const where: Record<string, unknown> = {};
    if (status) where.status = status;

    if (actor.role !== UserRole.ADMIN) {
      const projectIds = await this.financeTeam.projectIdsFor(actor.id);
      const unrouted = await this.unroutedProjectIds();
      const visible = [...new Set([...projectIds, ...unrouted])];
      // `In([])` matches nothing in TypeORM, which is the correct answer here —
      // a finance user assigned to no project, with every project rostered, has
      // no claims to review.
      where.projectId = In(visible);
    }

    return this.claimRepo.find({
      where,
      order: { createdAt: 'DESC' },
      take,
      skip,
    });
  }

  /** Projects with claims but no finance roster — visible to all of finance. */
  private async unroutedProjectIds(): Promise<string[]> {
    const rows: { projectId: string }[] = await this.claimRepo
      .createQueryBuilder('c')
      .select('DISTINCT c."projectId"', 'projectId')
      .where(
        `NOT EXISTS (SELECT 1 FROM project_finance_members m WHERE m."projectId" = c."projectId")`,
      )
      .getRawMany();
    return rows.map((r) => r.projectId);
  }

  async findOne(id: string, actor: ExpenseActor): Promise<ExpenseClaim> {
    const claim = await this.mustFind(id);
    await this.assertCanView(claim, actor);
    return claim;
  }

  /** The claim's history, for the detail screen's timeline. */
  async history(id: string, actor: ExpenseActor): Promise<ExpenseClaimEvent[]> {
    const claim = await this.mustFind(id);
    await this.assertCanView(claim, actor);
    return this.eventRepo.find({
      where: { claimId: claim.id },
      order: { createdAt: 'ASC' },
    });
  }

  /**
   * The full account number / UPI id, for actually making the transfer.
   *
   * Separate from `findOne` on purpose. The account number is `@Exclude`d from
   * the entity so it cannot leak through any ordinary response, and reading it
   * is a deliberate act by a named reviewer — so this endpoint is finance/admin
   * only, refuses claims that have not been approved (there is no reason to
   * read payout details for something nobody sanctioned), and writes an audit
   * event. That last part is what lets anyone ask, later, who looked.
   */
  async payoutDetails(
    id: string,
    actor: ExpenseActor,
  ): Promise<{
    claimNo: string;
    payoutMethod: PayoutMethod;
    accountHolder: string | null;
    bankName: string | null;
    accountNumber: string | null;
    ifsc: string | null;
    branch: string | null;
    upiId: string | null;
    amount: number;
    currency: string;
  }> {
    const claim = await this.mustFind(id);
    await this.assertCanDecide(claim, actor);
    if (
      claim.status !== ExpenseClaimStatus.APPROVED &&
      claim.status !== ExpenseClaimStatus.PAID
    ) {
      throw new BadRequestException(
        'Payout details are only available once the claim is approved.',
      );
    }
    await this.record(claim, ExpenseEventAction.PAYOUT_DETAILS_VIEWED, actor, {
      note: 'Payout details were read',
    });

    // `bankAccountNumber` and `upiId` are `select: false`, so the claim loaded
    // above does NOT carry them — that is the whole point. This is the one
    // query in the module that asks for them by name, which makes the set of
    // code paths that can see a payment address exactly one, and this one.
    const secrets = await this.claimRepo.findOne({
      where: { id: claim.id },
      select: { id: true, bankAccountNumber: true, upiId: true },
    });

    const payable = claim.approvedAmountPaise ?? claim.amountPaise;
    return {
      claimNo: claim.claimNo,
      payoutMethod: claim.payoutMethod,
      accountHolder: claim.bankAccountHolder,
      bankName: claim.bankName,
      accountNumber: secrets?.bankAccountNumber ?? null,
      ifsc: claim.bankIfsc,
      branch: claim.bankBranch,
      upiId: secrets?.upiId ?? null,
      amount: toRupees(payable),
      currency: claim.currency,
    };
  }

  /* ──────────────────────── decisions ──────────────────────── */

  async approve(
    id: string,
    dto: ApproveExpenseClaimDto,
    actor: ExpenseActor,
  ): Promise<ExpenseClaim> {
    const claim = await this.mustFind(id);
    await this.assertCanDecide(claim, actor);
    this.assertOpen(claim, 'approved');

    const approvedPaise =
      dto.approvedAmount === undefined
        ? claim.amountPaise
        : toPaise(dto.approvedAmount);
    if (approvedPaise > claim.amountPaise) {
      throw new BadRequestException(
        'The approved amount cannot exceed the amount claimed.',
      );
    }
    const partial = approvedPaise < claim.amountPaise;
    // A silent haircut is the complaint that comes back as "you paid me less
    // than I claimed and nobody said why", so the reason is mandatory when the
    // figure is cut — the claimant sees this note verbatim.
    if (partial && !dto.note?.trim()) {
      throw new BadRequestException(
        'Explain the reduction in `note` when approving less than the claimed amount.',
      );
    }

    const from = claim.status;
    claim.status = ExpenseClaimStatus.APPROVED;
    claim.approvedAmountPaise = approvedPaise;
    claim.decidedById = actor.id;
    claim.decidedByName = actor.email ?? null;
    claim.decidedAt = new Date();
    claim.decisionNote = dto.note?.trim() ?? null;
    const saved = await this.claimRepo.save(claim);

    await this.record(saved, ExpenseEventAction.APPROVED, actor, {
      fromStatus: from,
      toStatus: ExpenseClaimStatus.APPROVED,
      note: partial
        ? `Approved ${this.money(approvedPaise, claim.currency)} of ${this.money(claim.amountPaise, claim.currency)} — ${dto.note?.trim()}`
        : `Approved ${this.money(approvedPaise, claim.currency)}`,
    });

    void this.notifyClaimant(
      saved,
      NotificationType.EXPENSE_CLAIM,
      `Expense claim ${saved.claimNo} approved`,
      partial
        ? `Your claim ${saved.claimNo} — "${saved.title}" was approved for ${this.money(approvedPaise, saved.currency)} of the ${this.money(saved.amountPaise, saved.currency)} claimed. Reason: ${dto.note?.trim()}. The transfer follows separately.`
        : `Your claim ${saved.claimNo} — "${saved.title}" was approved in full for ${this.money(approvedPaise, saved.currency)}. The transfer follows separately.`,
    );
    return saved;
  }

  async reject(
    id: string,
    dto: RejectExpenseClaimDto,
    actor: ExpenseActor,
  ): Promise<ExpenseClaim> {
    const claim = await this.mustFind(id);
    await this.assertCanDecide(claim, actor);
    this.assertOpen(claim, 'rejected');

    const from = claim.status;
    claim.status = ExpenseClaimStatus.REJECTED;
    claim.decidedById = actor.id;
    claim.decidedByName = actor.email ?? null;
    claim.decidedAt = new Date();
    claim.decisionNote = dto.note.trim();
    const saved = await this.claimRepo.save(claim);

    await this.record(saved, ExpenseEventAction.REJECTED, actor, {
      fromStatus: from,
      toStatus: ExpenseClaimStatus.REJECTED,
      note: dto.note.trim(),
    });

    void this.notifyClaimant(
      saved,
      NotificationType.EXPENSE_CLAIM,
      `Expense claim ${saved.claimNo} rejected`,
      `Your claim ${saved.claimNo} — "${saved.title}" (${this.money(saved.amountPaise, saved.currency)}) was not approved. Reason: ${dto.note.trim()}`,
    );
    return saved;
  }

  /** Send it back for better evidence, keeping it alive rather than rejecting it. */
  async requestInfo(
    id: string,
    dto: RequestInfoDto,
    actor: ExpenseActor,
  ): Promise<ExpenseClaim> {
    const claim = await this.mustFind(id);
    await this.assertCanDecide(claim, actor);
    if (claim.status !== ExpenseClaimStatus.SUBMITTED) {
      throw new BadRequestException(
        `Only a submitted claim can be sent back — this one is ${claim.status}.`,
      );
    }

    const from = claim.status;
    claim.status = ExpenseClaimStatus.INFO_REQUESTED;
    claim.decisionNote = dto.note.trim();
    const saved = await this.claimRepo.save(claim);

    await this.record(saved, ExpenseEventAction.INFO_REQUESTED, actor, {
      fromStatus: from,
      toStatus: ExpenseClaimStatus.INFO_REQUESTED,
      note: dto.note.trim(),
    });

    void this.notifyClaimant(
      saved,
      NotificationType.EXPENSE_CLAIM,
      `More information needed for ${saved.claimNo}`,
      `Finance needs something else before they can process ${saved.claimNo} — "${saved.title}": ${dto.note.trim()}. Attach it to the claim and it goes straight back into their queue.`,
    );
    return saved;
  }

  /**
   * Record the transfer. Only an APPROVED claim can be paid — paying a
   * submitted or rejected one would be money leaving against no decision, which
   * is the single worst outcome this module can produce.
   */
  async markPaid(
    id: string,
    dto: MarkPaidDto,
    actor: ExpenseActor,
  ): Promise<ExpenseClaim> {
    const claim = await this.mustFind(id);
    await this.assertCanDecide(claim, actor);
    if (claim.status === ExpenseClaimStatus.PAID) {
      throw new BadRequestException(
        `${claim.claimNo} is already marked paid (reference ${claim.paymentReference}).`,
      );
    }
    if (claim.status !== ExpenseClaimStatus.APPROVED) {
      throw new BadRequestException(
        `Only an approved claim can be paid — this one is ${claim.status}.`,
      );
    }

    const from = claim.status;
    claim.status = ExpenseClaimStatus.PAID;
    claim.paidAt = new Date();
    claim.paidById = actor.id;
    claim.paymentReference = dto.paymentReference.trim();
    const saved = await this.claimRepo.save(claim);

    const paid = saved.approvedAmountPaise ?? saved.amountPaise;
    await this.record(saved, ExpenseEventAction.PAID, actor, {
      fromStatus: from,
      toStatus: ExpenseClaimStatus.PAID,
      note: `Paid ${this.money(paid, saved.currency)}, reference ${saved.paymentReference}${dto.note?.trim() ? ` — ${dto.note.trim()}` : ''}`,
    });

    const destination =
      saved.payoutMethod === PayoutMethod.UPI
        ? 'your UPI id'
        : `your ${saved.bankName ?? 'bank'} account ending ${saved.bankAccountLast4 ?? '****'}`;
    void this.notifyClaimant(
      saved,
      NotificationType.EXPENSE_PAID,
      `${this.money(paid, saved.currency)} reimbursed — ${saved.claimNo}`,
      `${this.money(paid, saved.currency)} for ${saved.claimNo} — "${saved.title}" has been transferred to ${destination}. Bank reference: ${saved.paymentReference}. Allow a working day for it to appear.`,
    );
    return saved;
  }

  /** Withdraw your own claim, while it is still undecided. */
  async cancel(
    id: string,
    dto: CancelExpenseClaimDto,
    actor: ExpenseActor,
  ): Promise<ExpenseClaim> {
    const claim = await this.mustFind(id);
    if (claim.raisedById !== actor.id) {
      throw new ForbiddenException('You can only cancel a claim you raised.');
    }
    if (!OPEN_STATUSES.includes(claim.status)) {
      throw new BadRequestException(
        `This claim is ${claim.status} and can no longer be withdrawn.`,
      );
    }

    const from = claim.status;
    claim.status = ExpenseClaimStatus.CANCELLED;
    const saved = await this.claimRepo.save(claim);
    await this.record(saved, ExpenseEventAction.CANCELLED, actor, {
      fromStatus: from,
      toStatus: ExpenseClaimStatus.CANCELLED,
      note: dto.note?.trim() ?? null,
    });
    void this.notifyReviewers(
      saved,
      `Claim ${saved.claimNo} withdrawn`,
      `${saved.raisedByName ?? 'The claimant'} withdrew ${saved.claimNo} — "${saved.title}". No action is needed.`,
    );
    return saved;
  }

  /* ───────────────────── access & helpers ───────────────────── */

  private async mustFind(id: string): Promise<ExpenseClaim> {
    const claim = await this.claimRepo.findOne({ where: { id } });
    if (!claim) throw new NotFoundException('Expense claim not found');
    return claim;
  }

  /**
   * Who may read a claim: the claimant, the project's finance reviewers, and
   * admin. Deliberately NOT HR and NOT the project's delivery manager — the
   * record carries the claimant's bank account, and neither of those roles
   * needs it to do their job.
   */
  private async assertCanView(
    claim: ExpenseClaim,
    actor: ExpenseActor,
  ): Promise<void> {
    if (claim.raisedById === actor.id) return;
    if (await this.financeTeam.canDecide(actor, claim.projectId)) return;
    throw new ForbiddenException(
      'Only the claimant and this project’s finance team can see this claim.',
    );
  }

  private async assertCanDecide(
    claim: ExpenseClaim,
    actor: ExpenseActor,
  ): Promise<void> {
    if (await this.financeTeam.canDecide(actor, claim.projectId)) {
      // A claimant who also happens to be on the project's finance team must
      // not decide their own claim. Self-approval is the oldest hole in any
      // expense system, and it is one line to close.
      if (claim.raisedById === actor.id) {
        throw new ForbiddenException(
          'You cannot decide a claim you raised yourself — ask another finance member or an admin.',
        );
      }
      return;
    }
    throw new ForbiddenException(
      'Only this project’s finance team can act on this claim.',
    );
  }

  private assertOpen(claim: ExpenseClaim, verb: string): void {
    if (!OPEN_STATUSES.includes(claim.status)) {
      throw new BadRequestException(
        `This claim is already ${claim.status} and cannot be ${verb}.`,
      );
    }
  }

  /** ₹12,450.50 — formatted once, so mail and in-app text always agree. */
  private money(paise: number, currency: string): string {
    const amount = toRupees(paise).toLocaleString('en-IN', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
    return currency === 'INR' ? `₹${amount}` : `${currency} ${amount}`;
  }

  /** Append one row to the claim's history. Never throws into the caller. */
  private async record(
    claim: ExpenseClaim,
    action: ExpenseEventAction,
    actor: ExpenseActor,
    opts: {
      fromStatus?: ExpenseClaimStatus | null;
      toStatus?: ExpenseClaimStatus | null;
      note?: string | null;
    } = {},
  ): Promise<void> {
    try {
      await this.eventRepo.save(
        this.eventRepo.create({
          claimId: claim.id,
          action,
          fromStatus: opts.fromStatus ?? null,
          toStatus: opts.toStatus ?? null,
          actorId: actor.id,
          actorName: actor.email ?? null,
          actorRole: (actor.role as string) ?? null,
          note: opts.note ?? null,
        }),
      );
    } catch (err: unknown) {
      // A failed history write must not undo a successful decision — but it is
      // an audit gap, so it is logged loudly rather than swallowed.
      this.logger.error(
        `Failed to record ${action} on claim ${claim.claimNo}: ${(err as Error)?.message}`,
      );
    }
  }

  /* ──────────────────── notifications & mail ──────────────────── */

  /**
   * Tell the claimant their claim is in, and tell the project's finance team
   * they have something to review. Never breaks `create()`.
   */
  private async notifyRaised(claim: ExpenseClaim): Promise<void> {
    const amount = this.money(claim.amountPaise, claim.currency);
    await this.notifyClaimant(
      claim,
      NotificationType.EXPENSE_CLAIM,
      `Expense claim ${claim.claimNo} submitted`,
      `Your claim ${claim.claimNo} — "${claim.title}" for ${amount} has been sent to the ${claim.projectName ?? 'project'} finance team. Attach the bill and your bank statement if you have not already; they cannot process it without them.`,
    );
    await this.notifyReviewers(
      claim,
      `New expense claim ${claim.claimNo} — ${amount}`,
      `${claim.raisedByName ?? 'An employee'} raised ${claim.claimNo} — "${claim.title}" for ${amount} against ${claim.projectName ?? 'a project'} (spent ${claim.expenseDate}, category ${claim.category}). Review the bill and bank statement, then approve or send it back.`,
    );
  }

  /**
   * In-app + email + push to the claimant.
   *
   * Each channel is attempted independently: a claimant with no push token, or
   * a mail server that is down, must not cost them the in-app record of a
   * decision about their own money.
   */
  private async notifyClaimant(
    claim: ExpenseClaim,
    type: NotificationType,
    title: string,
    body: string,
  ): Promise<void> {
    try {
      await this.notifications.createForUser(claim.raisedById, title, body, type);
      const claimant = await this.users
        .findOne(claim.raisedById)
        .catch(() => null);
      if (claimant?.email) await this.mail.send(claimant.email, title, body);
      if (claimant?.expoPushToken) {
        await this.notifications.sendToDevice(
          claimant.expoPushToken,
          title,
          body,
          { type: 'expense_claim', claimId: claim.id },
        );
      }
    } catch (err: unknown) {
      this.logger.error(
        `Failed to notify claimant of ${claim.claimNo}: ${(err as Error)?.message}`,
      );
    }
  }

  /** In-app + email + push to whoever reviews this project's claims. */
  private async notifyReviewers(
    claim: ExpenseClaim,
    title: string,
    body: string,
  ): Promise<void> {
    try {
      const { users, routed } = await this.financeTeam.reviewersFor(
        claim.projectId,
      );
      if (!users.length) {
        // Nobody at all holds the finance role. Loud, because from here on every
        // claim on every project lands in a queue with no reader.
        this.logger.error(
          `No finance user could be notified for claim ${claim.claimNo} (project ${claim.projectId}) — no active user holds the finance role`,
        );
        return;
      }
      // Say so in the message itself. A reviewer seeing a claim from a project
      // they do not own needs to know why it reached them, and the wording is
      // what prompts someone to fix the roster.
      const text = routed
        ? body
        : `${body}\n\nNote: ${claim.projectName ?? 'This project'} has no finance team assigned, so this went to all finance users. Ask an admin to assign an owner.`;

      await Promise.all(
        users.map(async (reviewer) => {
          await this.notifications
            .createForUser(
              reviewer.id,
              title,
              text,
              NotificationType.EXPENSE_CLAIM,
            )
            .catch(() => null);
          if (reviewer.email) await this.mail.send(reviewer.email, title, text);
        }),
      );
      const tokens = users
        .map((u) => u.expoPushToken)
        .filter((t): t is string => !!t);
      await this.notifications.sendToMultiple(tokens, title, text, {
        type: 'expense_claim',
        claimId: claim.id,
      });
    } catch (err: unknown) {
      this.logger.error(
        `Failed to notify finance of ${claim.claimNo}: ${(err as Error)?.message}`,
      );
    }
  }

  /* ───────────────────────── reporting ───────────────────────── */

  /**
   * Totals for the finance dashboard, in one grouped query rather than one
   * query per status. Amounts are summed in paise and converted once at the
   * edge, so the arithmetic never touches a float.
   */
  async summary(
    actor: ExpenseActor,
  ): Promise<{ status: string; count: number; amount: number }[]> {
    const qb = this.claimRepo
      .createQueryBuilder('c')
      .select('c.status', 'status')
      .addSelect('COUNT(*)::int', 'count')
      .addSelect('COALESCE(SUM(c."amountPaise"), 0)::bigint', 'paise')
      .groupBy('c.status');

    if (actor.role !== UserRole.ADMIN) {
      const projectIds = await this.financeTeam.projectIdsFor(actor.id);
      const visible = [...new Set([...projectIds, ...(await this.unroutedProjectIds())])];
      if (!visible.length) return [];
      qb.where('c."projectId" IN (:...visible)', { visible });
    }

    const rows: { status: string; count: number; paise: string }[] =
      await qb.getRawMany();
    return rows.map((r) => ({
      status: r.status,
      count: Number(r.count),
      amount: toRupees(Number(r.paise)),
    }));
  }
}
