import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import {
  DataSource,
  EntityManager,
  In,
  IsNull,
  MoreThan,
  Not,
  Repository,
} from 'typeorm';
import { createHash } from 'crypto';
import { Claim } from './entities/claim.entity';
import { ClaimReceipt } from './entities/claim-receipt.entity';
import { ClaimApproval } from './entities/claim-approval.entity';
import { Settlement } from './entities/settlement.entity';
import { ClaimPolicy } from './entities/claim-policy.entity';
import {
  ApprovalAction,
  ClaimStatus,
  EligibilityResult,
  FinancialTreatment,
  IN_FLIGHT_STATUSES,
  SettlementStatus,
  SettlementType,
  WITHDRAWABLE_STATUSES,
} from './entities/claim.enums';
import { PolicyResolutionService } from './policy-resolution.service';
import { BenefitBalanceService } from './benefit-balance.service';
import { ApprovalRoutingService } from './approval-routing.service';
import { CreateClaimDto } from './dto/create-claim.dto';
import { UpdateClaimDraftDto } from './dto/update-claim-draft.dto';
import { ReviseClaimDto } from './dto/revise-claim.dto';
import { DecideClaimDto, ClaimDecisionAction } from './dto/decide-claim.dto';
import {
  ProcessSettlementDto,
  SettlementStage,
} from './dto/process-settlement.dto';
import { Employee } from '../employees/entities/employee.entity';
import { UserRole } from '../users/entities/user.entity';
import { NotificationsService } from '../notifications/notifications.service';
import { NotificationType } from '../notifications/entities/notification.entity';
import { MailService } from '../mail/mail.service';
import { StorageService } from '../storage/storage.service';
import { AuditService } from '../audit/audit.service';
import { AuditAction } from '../audit/entities/audit-log.entity';
import { AccessControlService } from '../common/access/access-control.service';
import { clampPaging } from '../common/utils/pagination';

export interface ClaimFilters {
  employeeId?: string;
  categoryId?: string;
  status?: ClaimStatus;
  financialTreatment?: FinancialTreatment;
  from?: string;
  to?: string;
  /** Restrict results to these employee ids (Manager scope). Undefined = unrestricted (HR/Finance/Admin). */
  scopeEmployeeIds?: string[];
}

export interface ClaimActor {
  id: string;
  role: UserRole;
}

/** Claims are single-currency (INR) in V1 — see submit()/create() for the enforcement point. */
const BASE_CURRENCY = 'INR';

/** Statuses in which a receipt may still be attached — anything before a final decision or settlement start. */
const RECEIPT_UPLOAD_STATUSES = new Set<ClaimStatus>([
  ClaimStatus.DRAFT,
  ...IN_FLIGHT_STATUSES,
]);

@Injectable()
export class ClaimsService {
  private readonly logger = new Logger(ClaimsService.name);

  constructor(
    @InjectRepository(Claim) private readonly claimRepo: Repository<Claim>,
    @InjectRepository(ClaimReceipt)
    private readonly receiptRepo: Repository<ClaimReceipt>,
    @InjectRepository(ClaimApproval)
    private readonly approvalRepo: Repository<ClaimApproval>,
    @InjectRepository(Settlement)
    private readonly settlementRepo: Repository<Settlement>,
    @InjectRepository(ClaimPolicy)
    private readonly policyRepo: Repository<ClaimPolicy>,
    @InjectRepository(Employee)
    private readonly employeeRepo: Repository<Employee>,
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly policyResolution: PolicyResolutionService,
    private readonly benefitBalance: BenefitBalanceService,
    private readonly approvalRouting: ApprovalRoutingService,
    private readonly notifications: NotificationsService,
    private readonly mail: MailService,
    private readonly storage: StorageService,
    private readonly audit: AuditService,
    private readonly access: AccessControlService,
  ) {}

  private async mustFind(id: string): Promise<Claim> {
    const claim = await this.claimRepo.findOne({ where: { id } });
    if (!claim) throw new NotFoundException('Claim not found');
    return claim;
  }

  // ── Authorization (also used directly by ClaimsController) ─────────────────

  /**
   * Self, or HR/Finance/Admin (broad reviewer access), or the claimant's
   * direct reporting manager. A plain MANAGER never gets org-wide claim
   * access — only their own direct reports, resolved via Employee.managerId.
   */
  async assertCanAccessClaim(actor: ClaimActor, claim: Claim): Promise<void> {
    await this.assertCanAccessEmployeeClaims(actor, claim.employeeId);
  }

  async assertCanAccessEmployeeClaims(
    actor: ClaimActor,
    targetEmployeeId: string,
  ): Promise<void> {
    const employeeId = await this.access.employeeIdOf(actor);
    if (employeeId && employeeId === targetEmployeeId) return;
    if (this.access.has(actor, AccessControlService.CLAIM_BROAD_REVIEWERS))
      return;
    if (actor.role === UserRole.MANAGER && employeeId) {
      const target = await this.employeeRepo.findOne({
        where: { id: targetEmployeeId },
      });
      if (target?.managerId === employeeId) return;
    }
    throw new ForbiddenException('You do not have access to these claims.');
  }

  /**
   * Employee ids a Manager's `GET /claims` listing should be narrowed to
   * (self + direct reports). Returns null for HR/Finance/Admin, meaning
   * "unrestricted" — they retain their existing configured broad access.
   */
  async resolveManagerScopeEmployeeIds(
    actor: ClaimActor,
  ): Promise<string[] | null> {
    if (this.access.has(actor, AccessControlService.CLAIM_BROAD_REVIEWERS))
      return null;
    const employeeId = await this.access.employeeIdOf(actor);
    if (!employeeId) return [];
    if (actor.role !== UserRole.MANAGER) return [employeeId];
    const reports = await this.employeeRepo.find({
      where: { managerId: employeeId },
    });
    return [employeeId, ...reports.map((r) => r.id)];
  }

  // ── Read paths ──────────────────────────────────────────────────────────

  findByEmployee(employeeId: string): Promise<Claim[]> {
    return this.claimRepo.find({
      where: { employeeId },
      order: { createdAt: 'DESC' },
    });
  }

  async findAll(filters: ClaimFilters, limit?: number, offset?: number) {
    if (filters.scopeEmployeeIds && filters.scopeEmployeeIds.length === 0) {
      const { take, skip } = clampPaging(limit, offset);
      return { items: [], total: 0, limit: take, offset: skip };
    }
    const { take, skip } = clampPaging(limit, offset);
    const qb = this.claimRepo
      .createQueryBuilder('c')
      .orderBy('c.createdAt', 'DESC')
      .take(take)
      .skip(skip);
    if (filters.scopeEmployeeIds)
      qb.andWhere('c.employeeId IN (:...scopeIds)', {
        scopeIds: filters.scopeEmployeeIds,
      });
    if (filters.employeeId)
      qb.andWhere('c.employeeId = :employeeId', {
        employeeId: filters.employeeId,
      });
    if (filters.categoryId)
      qb.andWhere('c.categoryId = :categoryId', {
        categoryId: filters.categoryId,
      });
    if (filters.status)
      qb.andWhere('c.status = :status', { status: filters.status });
    if (filters.financialTreatment)
      qb.andWhere('c.financialTreatmentSnapshot = :ft', {
        ft: filters.financialTreatment,
      });
    if (filters.from && filters.to)
      qb.andWhere('c.expenseDate BETWEEN :from AND :to', {
        from: filters.from,
        to: filters.to,
      });
    const [items, total] = await qb.getManyAndCount();
    return { items, total, limit: take, offset: skip };
  }

  async findOne(id: string): Promise<Claim> {
    return this.mustFind(id);
  }

  getTimeline(claimId: string): Promise<ClaimApproval[]> {
    return this.approvalRepo.find({
      where: { claimId },
      order: { workflowStep: 'ASC', createdAt: 'ASC' },
    });
  }

  async getSettlement(claimId: string): Promise<Settlement | null> {
    return this.settlementRepo.findOne({
      where: { claimId },
      order: { createdAt: 'DESC' },
    });
  }

  /** Claims currently awaiting a decision from this user — backs the manager/finance/HR approvals inbox. */
  async findPendingForApprover(userId: string): Promise<Claim[]> {
    const rows = await this.approvalRepo.find({
      where: { approverId: userId, action: IsNull() },
    });
    const claimIds = [...new Set(rows.map((r) => r.claimId))];
    if (!claimIds.length) return [];
    return this.claimRepo.find({
      where: { id: In(claimIds) },
      order: { submittedAt: 'DESC' },
    });
  }

  async employeeSummary(employeeId: string) {
    const claims = await this.claimRepo.find({ where: { employeeId } });
    const sum = (rows: Claim[], field: 'claimedAmount' | 'approvedAmount') =>
      rows.reduce((s, c) => s + Number(c[field] ?? 0), 0);
    const pending = claims.filter((c) => IN_FLIGHT_STATUSES.has(c.status));
    const approved = claims.filter((c) =>
      [ClaimStatus.APPROVED, ClaimStatus.PARTIALLY_APPROVED].includes(c.status),
    );
    const settled = claims.filter((c) =>
      [ClaimStatus.REIMBURSED, ClaimStatus.SETTLED].includes(c.status),
    );
    return {
      totalClaimed: sum(claims, 'claimedAmount'),
      pending: sum(pending, 'claimedAmount'),
      approved: sum(approved, 'approvedAmount'),
      settled: sum(settled, 'approvedAmount'),
    };
  }

  /**
   * Employee-safe preview of the policy that WOULD apply to this category on
   * this expense date — just enough for the create-claim form to show/require
   * the right fields and receipt, without exposing financial
   * treatment/CTC/payroll terminology the employee never needs to see or set.
   * Never locks anything; the real resolution happens again (and only then
   * is snapshotted) at submit().
   */
  async previewPolicy(categoryId: string, expenseDate: string) {
    const policy = await this.policyResolution.resolve(
      categoryId,
      new Date(expenseDate),
    );
    if (!policy) return null;
    return {
      receiptRequired: policy.receiptRequired,
      requiredFields: policy.requiredFields ?? [],
      amountLimit: policy.amountLimit,
    };
  }

  // ── Create / draft ──────────────────────────────────────────────────────

  async create(dto: CreateClaimDto, employeeId: string): Promise<Claim> {
    const currency = (dto.currency ?? BASE_CURRENCY).toUpperCase();
    if (currency !== BASE_CURRENCY) {
      throw new BadRequestException(
        `Multi-currency claims are not supported in V1. All claims must be filed in ${BASE_CURRENCY}.`,
      );
    }
    const claim = this.claimRepo.create({
      employeeId,
      categoryId: dto.categoryId,
      projectId: dto.projectId ?? null,
      claimedAmount: dto.claimedAmount.toFixed(2),
      currency,
      baseCurrency: BASE_CURRENCY,
      expenseDate: new Date(dto.expenseDate),
      businessPurpose: dto.businessPurpose ?? null,
      notes: dto.notes ?? null,
      fields: dto.fields ?? null,
      status: ClaimStatus.DRAFT,
    });
    const saved = await this.claimRepo.save(claim);
    return dto.submit ? this.submit(saved.id, employeeId) : saved;
  }

  async updateDraft(
    id: string,
    dto: UpdateClaimDraftDto,
    employeeId: string,
  ): Promise<Claim> {
    const claim = await this.mustFind(id);
    if (claim.employeeId !== employeeId)
      throw new ForbiddenException('You can only edit your own claim.');
    if (claim.status !== ClaimStatus.DRAFT)
      throw new BadRequestException('Only draft claims can be edited.');

    if (dto.categoryId !== undefined) claim.categoryId = dto.categoryId;
    if (dto.projectId !== undefined) claim.projectId = dto.projectId;
    if (dto.claimedAmount !== undefined)
      claim.claimedAmount = dto.claimedAmount.toFixed(2);
    if (dto.expenseDate !== undefined)
      claim.expenseDate = new Date(dto.expenseDate);
    if (dto.businessPurpose !== undefined)
      claim.businessPurpose = dto.businessPurpose;
    if (dto.notes !== undefined) claim.notes = dto.notes;
    if (dto.fields !== undefined) claim.fields = dto.fields;
    return this.claimRepo.save(claim);
  }

  // ── Receipts ────────────────────────────────────────────────────────────

  async uploadReceipt(
    claimId: string,
    file: Express.Multer.File,
    uploadedBy: string,
  ): Promise<ClaimReceipt> {
    const claim = await this.mustFind(claimId);
    if (!RECEIPT_UPLOAD_STATUSES.has(claim.status)) {
      throw new BadRequestException(
        'Receipts can only be attached before a claim has been finally decided or entered settlement.',
      );
    }
    const fileHash = createHash('sha256').update(file.buffer).digest('hex');
    const storagePath = await this.storage.uploadFile(
      `claims/${claimId}/${Date.now()}-${file.originalname}`,
      file.buffer,
      file.mimetype,
    );
    return this.receiptRepo.save(
      this.receiptRepo.create({
        claimId,
        fileUrl: storagePath,
        fileName: file.originalname,
        fileType: file.mimetype,
        fileHash,
        uploadedBy,
      }),
    );
  }

  async listReceipts(claimId: string) {
    const receipts = await this.receiptRepo.find({ where: { claimId } });
    if (!receipts.length) return [];
    const signed = await this.storage.getSignedUrls(
      receipts.map((r) => r.fileUrl),
      300,
    );
    return receipts.map((r) => ({
      ...r,
      downloadUrl: signed.get(r.fileUrl) ?? null,
    }));
  }

  // ── Submission (policy resolution + eligibility + snapshot + reservation + routing) ──
  // Runs inside a transaction, with the Claim row locked for its duration, so
  // a double-tapped Submit can never both succeed past the DRAFT check, and
  // the benefit-balance reservation and the claim's persisted state can never
  // diverge on a mid-way failure.

  async submit(id: string, employeeId: string): Promise<Claim> {
    let notifyApproverId: string | null = null;

    const claim = await this.dataSource.transaction(async (manager) => {
      const claimRepo = manager.getRepository(Claim);
      const approvalRepo = manager.getRepository(ClaimApproval);

      const claim = await claimRepo.findOne({
        where: { id },
        lock: { mode: 'pessimistic_write' },
      });
      if (!claim) throw new NotFoundException('Claim not found');
      if (claim.employeeId !== employeeId)
        throw new ForbiddenException('You can only submit your own claim.');
      if (claim.status !== ClaimStatus.DRAFT)
        throw new BadRequestException('Only draft claims can be submitted.');

      const policy = await this.policyResolution.resolve(
        claim.categoryId,
        claim.expenseDate,
      );
      if (!policy) {
        throw new BadRequestException(
          'No policy is configured for this category on the selected expense date. Contact HR/Admin.',
        );
      }
      if (!policy.approvalWorkflow?.steps?.length) {
        throw new BadRequestException(
          'This category has no approval workflow configured.',
        );
      }

      this.validateRequiredFields(policy, claim);
      const eligibility = await this.evaluateEligibility(
        manager,
        policy,
        claim,
      );
      if (eligibility.result === EligibilityResult.INELIGIBLE) {
        throw new BadRequestException(
          eligibility.reason ?? 'This claim is not eligible.',
        );
      }

      // Snapshot — the full policy config as it existed at submission, locked
      // for the life of this claim and immune to future policy edits.
      claim.policyId = policy.id;
      claim.policyVersion = policy.version;
      claim.financialTreatmentSnapshot = policy.financialTreatment;
      claim.ctcImpactSnapshot = policy.ctcImpact;
      claim.payrollTreatmentSnapshot = policy.payrollTreatment;
      claim.policySnapshot = {
        version: policy.version,
        effectiveFrom: policy.effectiveFrom,
        effectiveTo: policy.effectiveTo,
        financialTreatment: policy.financialTreatment,
        ctcImpact: policy.ctcImpact,
        payrollTreatment: policy.payrollTreatment,
        amountLimit: policy.amountLimit,
        frequencyLimit: policy.frequencyLimit,
        limitResetCycle: policy.limitResetCycle,
        limitResetBasis: policy.limitResetBasis,
        receiptRequired: policy.receiptRequired,
        requiredFields: policy.requiredFields,
        duplicateRules: policy.duplicateRules,
        eligibilityRules: policy.eligibilityRules,
        approvalWorkflowId: policy.approvalWorkflowId,
        settlementType: policy.settlementType,
        eligibility,
      };
      claim.baseAmount = claim.claimedAmount;
      claim.fxRateDate = claim.expenseDate;

      if (
        policy.financialTreatment === FinancialTreatment.COMPENSATION_BENEFIT &&
        policy.reserveBenefitBalance
      ) {
        const employee = await manager
          .getRepository(Employee)
          .findOne({ where: { id: employeeId } });
        const balance = await this.benefitBalance.reserve(
          {
            employeeId,
            categoryId: claim.categoryId,
            policy,
            expenseDate: claim.expenseDate,
            joinDate: employee?.dateOfJoining,
            amount: Number(claim.claimedAmount),
          },
          manager,
        );
        claim.benefitBalanceId = balance.id;
        claim.reservedAmount = claim.claimedAmount;
      }

      const firstStep = [...policy.approvalWorkflow.steps].sort(
        (a, b) => a.order - b.order,
      )[0];
      const resolved = await this.approvalRouting.resolve(
        firstStep,
        employeeId,
        { projectId: claim.projectId },
      );
      await approvalRepo.save(
        approvalRepo.create({
          claimId: claim.id,
          workflowStep: firstStep.order,
          approverType: firstStep.approverType,
          approverId: resolved.approverId,
          isAdminEscalation: resolved.isAdminEscalation,
        }),
      );

      claim.status = firstStep.reviewStatus;
      claim.currentStepOrder = firstStep.order;
      claim.submittedAt = new Date();
      notifyApproverId = resolved.approverId;

      return claimRepo.save(claim);
    });

    void this.notifySubmitted(claim, notifyApproverId);
    return claim;
  }

  private validateRequiredFields(policy: ClaimPolicy, claim: Claim): void {
    const missing = (policy.requiredFields ?? []).filter((f) => {
      const v = (claim.fields as Record<string, unknown> | null)?.[f];
      return v === undefined || v === null || v === '';
    });
    if (missing.length) {
      throw new BadRequestException(
        `Missing required field(s): ${missing.join(', ')}`,
      );
    }
  }

  /**
   * Full eligibility evaluation — receipt requirement, amount limit,
   * frequency limit, and configured duplicate rules. Used both at initial
   * submit() and, in full, again at resubmit() after a revision: a revised
   * amount that now exceeds the policy limit (or trips a frequency/duplicate
   * rule) must never be silently accepted just because required-fields still
   * validate.
   */
  private async evaluateEligibility(
    manager: EntityManager,
    policy: ClaimPolicy,
    claim: Claim,
  ): Promise<{ result: EligibilityResult; reason?: string }> {
    const amount = Number(claim.claimedAmount);

    if (policy.receiptRequired) {
      const receiptCount = await manager
        .getRepository(ClaimReceipt)
        .count({ where: { claimId: claim.id } });
      if (receiptCount === 0) {
        return {
          result: EligibilityResult.INELIGIBLE,
          reason: 'A receipt is required for this category.',
        };
      }
    }

    if (policy.amountLimit && amount > Number(policy.amountLimit)) {
      return {
        result: EligibilityResult.FLAGGED,
        reason: `Claimed amount (${amount}) exceeds the policy limit of ${policy.amountLimit}; flagged for review.`,
      };
    }

    if (policy.frequencyLimit) {
      const since = new Date(
        Date.now() - policy.frequencyLimit.periodDays * 86_400_000,
      );
      const count = await manager.getRepository(Claim).count({
        where: {
          employeeId: claim.employeeId,
          categoryId: claim.categoryId,
          createdAt: MoreThan(since),
          // Excludes this claim's own row — matters on resubmission, where the
          // claim already exists and would otherwise always count itself.
          id: Not(claim.id ?? '00000000-0000-0000-0000-000000000000'),
        },
      });
      if (count >= policy.frequencyLimit.count) {
        return {
          result: EligibilityResult.FLAGGED,
          reason: `This is the ${count + 1}th claim in this category within ${policy.frequencyLimit.periodDays} days; flagged for review.`,
        };
      }
    }

    if (await this.isDuplicate(manager, policy, claim)) {
      return {
        result: EligibilityResult.FLAGGED,
        reason: 'A potential duplicate claim was found; flagged for review.',
      };
    }

    return { result: EligibilityResult.ELIGIBLE };
  }

  /**
   * Existence check across ALL matching candidate claims — not just the
   * first row Postgres happens to return. Everything (including the
   * receiptHash rule) is folded into one query so a duplicate is detected
   * regardless of which other claim actually carries the match.
   */
  private async isDuplicate(
    manager: EntityManager,
    policy: ClaimPolicy,
    claim: Claim,
  ): Promise<boolean> {
    const rules = policy.duplicateRules;
    if (!rules?.matchOn?.length) return false;

    const qb = manager
      .getRepository(Claim)
      .createQueryBuilder('c')
      .where('c.employeeId = :employeeId', { employeeId: claim.employeeId })
      .andWhere('c.id != :id', {
        id: claim.id ?? '00000000-0000-0000-0000-000000000000',
      })
      .andWhere('c.status NOT IN (:...excluded)', {
        excluded: [ClaimStatus.REJECTED, ClaimStatus.CANCELLED],
      });

    if (rules.matchOn.includes('category'))
      qb.andWhere('c.categoryId = :categoryId', {
        categoryId: claim.categoryId,
      });
    if (rules.matchOn.includes('amount'))
      qb.andWhere('c.claimedAmount = :amount', { amount: claim.claimedAmount });
    if (rules.matchOn.includes('vendor'))
      qb.andWhere(`c.fields->>'vendor' = :vendor`, {
        vendor:
          (claim.fields as Record<string, unknown> | null)?.vendor ?? null,
      });
    if (rules.matchOn.includes('expenseDate')) {
      if (rules.dateWindowDays) {
        const from = new Date(claim.expenseDate);
        from.setDate(from.getDate() - rules.dateWindowDays);
        const to = new Date(claim.expenseDate);
        to.setDate(to.getDate() + rules.dateWindowDays);
        qb.andWhere('c.expenseDate BETWEEN :from AND :to', { from, to });
      } else {
        qb.andWhere('c.expenseDate = :expenseDate', {
          expenseDate: claim.expenseDate,
        });
      }
    }

    if (rules.matchOn.includes('receiptHash')) {
      const mine = (
        await manager
          .getRepository(ClaimReceipt)
          .find({ where: { claimId: claim.id } })
      )
        .map((r) => r.fileHash)
        .filter((h): h is string => !!h);
      if (!mine.length) return false; // nothing to compare yet — can't be a duplicate by hash
      qb.andWhere(
        `EXISTS (SELECT 1 FROM claim_receipts cr WHERE cr."claimId" = c.id AND cr."fileHash" IN (:...hashes))`,
        { hashes: mine },
      );
    }

    const count = await qb.getCount();
    return count > 0;
  }

  // ── Decisions (approve / partially approve / reject / request revision) ──
  //
  // Runs inside a transaction with the Claim row AND the active ClaimApproval
  // row both pessimistic_write-locked, so two concurrent decisions on the
  // same claim serialize: the second transaction blocks until the first
  // commits, then re-reads fresh state and finds the step already decided —
  // it fails cleanly (ConflictException) rather than double-applying a
  // decision or double-mutating the benefit balance. The benefit-balance
  // mutation happens with the SAME manager, so it can never commit while the
  // claim's own state change rolls back, or vice versa.

  async decide(
    id: string,
    actor: ClaimActor,
    dto: DecideClaimDto,
  ): Promise<Claim> {
    type Outcome =
      { kind: 'advanced'; approverId: string | null } | { kind: 'decision' };

    const { claim, outcome, before } = await this.dataSource.transaction(
      async (manager) => {
        const claimRepo = manager.getRepository(Claim);
        const approvalRepo = manager.getRepository(ClaimApproval);

        const claim = await claimRepo.findOne({
          where: { id },
          lock: { mode: 'pessimistic_write' },
        });
        if (!claim) throw new NotFoundException('Claim not found');

        // Self-approval is checked independently of role — BEFORE the Admin
        // bypass below — so an Admin can never approve/reject/decide their own
        // claim just by holding the Admin role.
        const claimantUser = await manager.getRepository(Employee).findOne({
          where: { id: claim.employeeId },
          relations: { user: true },
        });
        if (claimantUser?.user?.id === actor.id) {
          throw new ForbiddenException(
            'You cannot approve, reject, or otherwise decide your own claim.',
          );
        }

        if (!IN_FLIGHT_STATUSES.has(claim.status)) {
          throw new BadRequestException(
            'This claim is not currently awaiting a decision.',
          );
        }

        const approvalRow = await approvalRepo.findOne({
          where: {
            claimId: id,
            workflowStep: claim.currentStepOrder,
            action: IsNull(),
          },
          order: { createdAt: 'DESC' },
          lock: { mode: 'pessimistic_write' },
        });
        if (!approvalRow) {
          // Someone else's concurrent decide() already committed and consumed
          // this step (or advanced/finalized the claim) between our read and
          // our lock acquisition.
          throw new ConflictException(
            'This claim was already decided — possibly by another request — and is no longer awaiting action at this step.',
          );
        }

        if (
          actor.id !== approvalRow.approverId &&
          actor.role !== UserRole.ADMIN
        ) {
          throw new ForbiddenException(
            'You are not the assigned approver for this claim.',
          );
        }

        const policy = await manager.getRepository(ClaimPolicy).findOne({
          where: { id: claim.policyId! },
          relations: { approvalWorkflow: true },
        });
        if (!policy) throw new NotFoundException('Policy not found');
        const steps = [...policy.approvalWorkflow.steps].sort(
          (a, b) => a.order - b.order,
        );
        const stepConfig = steps.find(
          (s) => s.order === claim.currentStepOrder,
        );
        if (!stepConfig)
          throw new NotFoundException('Approval step configuration not found.');

        const before = {
          status: claim.status,
          approvedAmount: claim.approvedAmount,
          rejectedAmount: claim.rejectedAmount,
        };
        let outcome: Outcome = { kind: 'decision' };

        if (
          dto.action === ClaimDecisionAction.APPROVE ||
          dto.action === ClaimDecisionAction.PARTIALLY_APPROVE
        ) {
          const isPartial =
            dto.action === ClaimDecisionAction.PARTIALLY_APPROVE;
          const approvedAmount = isPartial
            ? dto.approvedAmount!
            : Number(claim.claimedAmount);
          if (isPartial) {
            if (!dto.reason)
              throw new BadRequestException(
                'A reason is required when adjusting the approved amount.',
              );
            if (
              !(approvedAmount > 0) ||
              approvedAmount >= Number(claim.claimedAmount)
            ) {
              throw new BadRequestException(
                'Partial approval amount must be greater than zero and less than the claimed amount.',
              );
            }
          }

          approvalRow.action = isPartial
            ? ApprovalAction.PARTIALLY_APPROVED
            : ApprovalAction.APPROVED;
          approvalRow.approverId = actor.id;
          approvalRow.comments = dto.reason ?? dto.comments ?? null;
          approvalRow.approvedAmount = approvedAmount.toFixed(2);
          approvalRow.actionAt = new Date();
          await approvalRepo.save(approvalRow);

          const nextStep = steps.find((s) => s.order === stepConfig.order + 1);
          if (nextStep) {
            // The live status always reflects the CURRENT workflow state — the
            // step that now owns the decision — never the completed step's own
            // "approved" label (that belongs on the ClaimApproval row / audit
            // history / timeline, not on the claim's live status).
            claim.status = nextStep.reviewStatus;
            claim.currentStepOrder = nextStep.order;
            const resolved = await this.approvalRouting.resolve(
              nextStep,
              claim.employeeId,
              { projectId: claim.projectId },
            );
            await approvalRepo.save(
              approvalRepo.create({
                claimId: claim.id,
                workflowStep: nextStep.order,
                approverType: nextStep.approverType,
                approverId: resolved.approverId,
                isAdminEscalation: resolved.isAdminEscalation,
              }),
            );
            await claimRepo.save(claim);
            outcome = { kind: 'advanced', approverId: resolved.approverId };
          } else {
            claim.approvedAmount = approvedAmount.toFixed(2);
            claim.rejectedAmount = (
              Number(claim.claimedAmount) - approvedAmount
            ).toFixed(2);
            claim.adjustmentReason = isPartial ? (dto.reason ?? null) : null;
            claim.status = isPartial
              ? ClaimStatus.PARTIALLY_APPROVED
              : ClaimStatus.APPROVED;
            claim.approvedAt = new Date();
            await this.finalizeApproval(manager, claim, policy);
            outcome = { kind: 'decision' };
          }
        } else if (dto.action === ClaimDecisionAction.REJECT) {
          if (!dto.reason)
            throw new BadRequestException(
              'A reason is required to reject a claim.',
            );
          approvalRow.action = ApprovalAction.REJECTED;
          approvalRow.approverId = actor.id;
          approvalRow.comments = dto.reason;
          approvalRow.actionAt = new Date();
          await approvalRepo.save(approvalRow);

          claim.status = ClaimStatus.REJECTED;
          claim.approvedAmount = '0.00';
          claim.rejectedAmount = claim.claimedAmount;
          if (claim.benefitBalanceId && Number(claim.reservedAmount ?? 0) > 0) {
            await this.benefitBalance.release(
              claim.benefitBalanceId,
              Number(claim.reservedAmount),
              manager,
            );
            claim.reservedAmount = '0.00';
          }
          await claimRepo.save(claim);
          outcome = { kind: 'decision' };
        } else {
          // REQUEST_REVISION
          if (!dto.reason)
            throw new BadRequestException(
              'A reason is required to request a revision.',
            );
          approvalRow.action = ApprovalAction.REVISION_REQUESTED;
          approvalRow.approverId = actor.id;
          approvalRow.comments = dto.reason;
          approvalRow.actionAt = new Date();
          await approvalRepo.save(approvalRow);

          claim.status = ClaimStatus.REVISION_REQUIRED;
          claim.revisionReason = dto.reason;
          await claimRepo.save(claim);
          outcome = { kind: 'decision' };
        }

        return { claim, outcome, before };
      },
    );

    if (outcome.kind === 'advanced')
      void this.notifyStepAdvanced(claim, outcome.approverId);
    else void this.notifyDecision(claim);
    void this.audit.record({
      action:
        dto.action === ClaimDecisionAction.REJECT
          ? AuditAction.REJECTED
          : dto.action === ClaimDecisionAction.REQUEST_REVISION
            ? AuditAction.UPDATED
            : AuditAction.APPROVED,
      entityType: 'claim',
      entityId: claim.id,
      actor: { id: actor.id, role: actor.role },
      subjectId: claim.employeeId,
      changes: this.audit.diff(
        before,
        {
          status: claim.status,
          approvedAmount: claim.approvedAmount,
          rejectedAmount: claim.rejectedAmount,
        },
        {
          status: 'Status',
          approvedAmount: 'Approved amount',
          rejectedAmount: 'Adjusted amount',
        },
      ),
      summary: `${dto.action} on claim (policy v${claim.policyVersion})`,
    });

    return claim;
  }

  /** Must be called with the `manager` of the same transaction that locked `claim`. */
  private async finalizeApproval(
    manager: EntityManager,
    claim: Claim,
    policy: ClaimPolicy,
  ): Promise<void> {
    if (claim.benefitBalanceId) {
      await this.benefitBalance.approveConsume(
        claim.benefitBalanceId,
        Number(claim.reservedAmount ?? 0),
        Number(claim.approvedAmount),
        manager,
      );
      claim.reservedAmount = '0.00';
    }
    claim.status =
      policy.settlementType === SettlementType.PAYROLL_SETTLEMENT
        ? ClaimStatus.PAYROLL_PENDING
        : ClaimStatus.PAYMENT_PENDING;
    await manager.getRepository(Claim).save(claim);
    await manager.getRepository(Settlement).save(
      manager.getRepository(Settlement).create({
        claimId: claim.id,
        amount: claim.approvedAmount!,
        settlementType: policy.settlementType,
        status: SettlementStatus.PENDING,
      }),
    );
  }

  // ── Revision resubmission ───────────────────────────────────────────────
  // Also transaction-locked: re-runs full eligibility (not just required
  // fields) against the revised amount/fields, and — if the amount changed —
  // adjusts the benefit reservation in the same transaction as the claim
  // update.

  async resubmit(
    id: string,
    employeeId: string,
    dto: ReviseClaimDto,
  ): Promise<Claim> {
    let notifyApproverId: string | null = null;

    const claim = await this.dataSource.transaction(async (manager) => {
      const claimRepo = manager.getRepository(Claim);
      const approvalRepo = manager.getRepository(ClaimApproval);

      const claim = await claimRepo.findOne({
        where: { id },
        lock: { mode: 'pessimistic_write' },
      });
      if (!claim) throw new NotFoundException('Claim not found');
      if (claim.employeeId !== employeeId)
        throw new ForbiddenException('You can only revise your own claim.');
      if (claim.status !== ClaimStatus.REVISION_REQUIRED) {
        throw new BadRequestException(
          'Only claims in revision can be resubmitted.',
        );
      }

      const policy = await manager.getRepository(ClaimPolicy).findOne({
        where: { id: claim.policyId! },
        relations: { approvalWorkflow: true },
      });
      if (!policy) throw new NotFoundException('Policy not found');

      const amountChanged =
        dto.claimedAmount !== undefined &&
        dto.claimedAmount !== Number(claim.claimedAmount);

      if (dto.fields !== undefined) claim.fields = dto.fields;
      if (dto.businessPurpose !== undefined)
        claim.businessPurpose = dto.businessPurpose;
      if (dto.notes !== undefined) claim.notes = dto.notes;
      if (amountChanged) {
        claim.claimedAmount = dto.claimedAmount!.toFixed(2);
        claim.baseAmount = claim.claimedAmount;
      }

      // Full re-evaluation — required fields AND amount limit / frequency /
      // duplicate / receipt rules. A revised amount that now exceeds the
      // policy limit must be caught here, not silently accepted.
      this.validateRequiredFields(policy, claim);
      const eligibility = await this.evaluateEligibility(
        manager,
        policy,
        claim,
      );
      if (eligibility.result === EligibilityResult.INELIGIBLE) {
        throw new BadRequestException(
          eligibility.reason ?? 'This claim is not eligible.',
        );
      }
      claim.policySnapshot = {
        ...(claim.policySnapshot as Record<string, unknown> | null),
        eligibility,
      };

      if (amountChanged && claim.benefitBalanceId) {
        await this.benefitBalance.adjustReservation(
          claim.benefitBalanceId,
          Number(claim.reservedAmount ?? 0),
          dto.claimedAmount!,
          manager,
        );
        claim.reservedAmount = dto.claimedAmount!.toFixed(2);
      }

      const steps = [...policy.approvalWorkflow.steps].sort(
        (a, b) => a.order - b.order,
      );
      const lastRevisionRequest = await approvalRepo.findOne({
        where: { claimId: id, action: ApprovalAction.REVISION_REQUESTED },
        order: { createdAt: 'DESC' },
      });
      const stepConfig =
        steps.find((s) => s.order === lastRevisionRequest?.workflowStep) ??
        steps[0];

      const resolved = await this.approvalRouting.resolve(
        stepConfig,
        employeeId,
        { projectId: claim.projectId },
      );
      await approvalRepo.save(
        approvalRepo.create({
          claimId: claim.id,
          workflowStep: stepConfig.order,
          approverType: stepConfig.approverType,
          approverId: resolved.approverId,
          isAdminEscalation: resolved.isAdminEscalation,
        }),
      );

      claim.status = ClaimStatus.RESUBMITTED;
      claim.currentStepOrder = stepConfig.order;
      claim.revisionReason = null;
      notifyApproverId = resolved.approverId;

      return claimRepo.save(claim);
    });

    void this.notifyResubmitted(claim, notifyApproverId);
    return claim;
  }

  // ── Withdrawal / cancellation ───────────────────────────────────────────
  // Employees may withdraw only before any approver action (unchanged, strict
  // rule). Admin/HR/Finance may cancel any time before benefit consumption or
  // settlement has started — once the approved amount has been consumed (or
  // a settlement record exists), the claim can no longer be cancelled in V1;
  // reversing a consumed benefit requires a compensating transaction this
  // module does not yet implement.

  private isEmployeeWithdrawable(status: ClaimStatus): boolean {
    return status === ClaimStatus.DRAFT || WITHDRAWABLE_STATUSES.has(status);
  }

  private isAdminCancellable(status: ClaimStatus): boolean {
    return status === ClaimStatus.DRAFT || IN_FLIGHT_STATUSES.has(status);
  }

  async withdraw(id: string, employeeId: string): Promise<Claim> {
    return this.cancelWithLock(id, {
      check: (claim) => {
        if (claim.employeeId !== employeeId)
          throw new ForbiddenException('You can only withdraw your own claim.');
        if (!this.isEmployeeWithdrawable(claim.status)) {
          throw new BadRequestException(
            'This claim can no longer be withdrawn — an approver has already acted on it.',
          );
        }
      },
      actorId: employeeId,
      reason: 'Withdrawn by employee',
    });
  }

  async adminCancel(
    id: string,
    actorId: string,
    reason: string,
  ): Promise<Claim> {
    return this.cancelWithLock(id, {
      check: (claim) => {
        if (!this.isAdminCancellable(claim.status)) {
          throw new BadRequestException(
            'This claim cannot be cancelled — its approved amount has already been consumed, or settlement has started. Cancellation is only allowed before consumption.',
          );
        }
      },
      actorId,
      reason: reason || 'Cancelled by administrator',
    });
  }

  private async cancelWithLock(
    id: string,
    opts: { check: (claim: Claim) => void; actorId: string; reason: string },
  ): Promise<Claim> {
    const claim = await this.dataSource.transaction(async (manager) => {
      const claimRepo = manager.getRepository(Claim);
      const claim = await claimRepo.findOne({
        where: { id },
        lock: { mode: 'pessimistic_write' },
      });
      if (!claim) throw new NotFoundException('Claim not found');
      opts.check(claim);

      if (claim.benefitBalanceId && Number(claim.reservedAmount ?? 0) > 0) {
        await this.benefitBalance.release(
          claim.benefitBalanceId,
          Number(claim.reservedAmount),
          manager,
        );
        claim.reservedAmount = '0.00';
      }
      claim.status = ClaimStatus.CANCELLED;
      claim.cancelledBy = opts.actorId;
      claim.cancelReason = opts.reason;
      return claimRepo.save(claim);
    });
    void this.notifyCancelled(claim);
    return claim;
  }

  // ── Settlement ──────────────────────────────────────────────────────────

  async processSettlement(
    id: string,
    dto: ProcessSettlementDto,
  ): Promise<Claim> {
    const claim = await this.mustFind(id);
    if (
      ![
        ClaimStatus.PAYMENT_PENDING,
        ClaimStatus.PAYMENT_PROCESSING,
        ClaimStatus.PAYROLL_PENDING,
        ClaimStatus.PAYROLL_PROCESSING,
      ].includes(claim.status)
    ) {
      throw new BadRequestException('This claim is not awaiting settlement.');
    }
    const settlement = await this.settlementRepo.findOne({
      where: { claimId: id },
      order: { createdAt: 'DESC' },
    });
    if (!settlement)
      throw new NotFoundException('No settlement found for this claim.');

    if (dto.stage === SettlementStage.PROCESSING) {
      claim.status =
        settlement.settlementType === SettlementType.REIMBURSEMENT
          ? ClaimStatus.PAYMENT_PROCESSING
          : ClaimStatus.PAYROLL_PROCESSING;
      settlement.status = SettlementStatus.PROCESSING;
    } else {
      claim.status =
        settlement.settlementType === SettlementType.REIMBURSEMENT
          ? ClaimStatus.REIMBURSED
          : ClaimStatus.SETTLED;
      claim.settledAt = new Date();
      settlement.status = SettlementStatus.COMPLETED;
      settlement.paymentDate = new Date();
      settlement.paymentReference = dto.paymentReference ?? null;
      settlement.paymentMethod = dto.paymentMethod ?? null;
    }
    await this.settlementRepo.save(settlement);
    const saved = await this.claimRepo.save(claim);
    void this.notifySettled(saved);
    return saved;
  }

  // ── Notifications (fire-and-forget, after commit; mirrors LeavesService's notify/notifyApplied pattern) ──

  private async employeeUser(employeeId: string) {
    const employee = await this.employeeRepo.findOne({
      where: { id: employeeId },
      relations: { user: true },
    });
    return employee?.user ?? null;
  }

  private async notifySubmitted(
    claim: Claim,
    approverId: string | null,
  ): Promise<void> {
    try {
      const user = await this.employeeUser(claim.employeeId);
      const title = 'Claim submitted';
      const body = `Your claim for ${claim.claimedAmount} ${claim.currency} has been submitted and is pending approval.`;
      if (user) {
        await this.notifications.createForUser(
          user.id,
          title,
          body,
          NotificationType.CLAIM,
        );
        if (user.email) await this.mail.send(user.email, title, body);
        if (user.expoPushToken)
          await this.notifications.sendToDevice(
            user.expoPushToken,
            title,
            body,
            {
              type: 'claim',
              claimId: claim.id,
            },
          );
      }
      if (approverId) {
        await this.notifications.createForUser(
          approverId,
          'New claim pending approval',
          `A claim for ${claim.claimedAmount} ${claim.currency} is awaiting your review.`,
          NotificationType.CLAIM,
        );
      }
    } catch (err: any) {
      this.logger.error(
        `Failed to send claim-submitted notification: ${err?.message}`,
      );
    }
  }

  private async notifyStepAdvanced(
    claim: Claim,
    approverId: string | null,
  ): Promise<void> {
    try {
      if (approverId)
        await this.notifications.createForUser(
          approverId,
          'Claim pending your review',
          `A claim for ${claim.claimedAmount} ${claim.currency} is awaiting your review.`,
          NotificationType.CLAIM,
        );
    } catch (err: any) {
      this.logger.error(
        `Failed to send claim step-advanced notification: ${err?.message}`,
      );
    }
  }

  private async notifyDecision(claim: Claim): Promise<void> {
    try {
      const user = await this.employeeUser(claim.employeeId);
      if (!user) return;
      const titles: Partial<Record<ClaimStatus, string>> = {
        [ClaimStatus.APPROVED]: 'Claim approved',
        [ClaimStatus.PARTIALLY_APPROVED]: 'Claim partially approved',
        [ClaimStatus.REJECTED]: 'Claim rejected',
        [ClaimStatus.REVISION_REQUIRED]: 'Revision requested on your claim',
      };
      const title = titles[claim.status] ?? 'Claim update';
      const body =
        claim.status === ClaimStatus.PARTIALLY_APPROVED
          ? `Approved ${claim.approvedAmount} of ${claim.claimedAmount} ${claim.currency}. ${claim.adjustmentReason ?? ''}`.trim()
          : claim.status === ClaimStatus.REJECTED
            ? `Your claim was rejected.`
            : claim.status === ClaimStatus.REVISION_REQUIRED
              ? `Please review and resubmit: ${claim.revisionReason ?? ''}`.trim()
              : `Your claim for ${claim.claimedAmount} ${claim.currency} has been approved.`;
      await this.notifications.createForUser(
        user.id,
        title,
        body,
        NotificationType.CLAIM,
      );
      if (user.email) await this.mail.send(user.email, title, body);
      if (user.expoPushToken)
        await this.notifications.sendToDevice(user.expoPushToken, title, body, {
          type: 'claim',
          claimId: claim.id,
        });
    } catch (err: any) {
      this.logger.error(
        `Failed to send claim-decision notification: ${err?.message}`,
      );
    }
  }

  private async notifyResubmitted(
    claim: Claim,
    approverId: string | null,
  ): Promise<void> {
    try {
      if (approverId)
        await this.notifications.createForUser(
          approverId,
          'Claim resubmitted',
          `A revised claim for ${claim.claimedAmount} ${claim.currency} is awaiting your review.`,
          NotificationType.CLAIM,
        );
    } catch (err: any) {
      this.logger.error(
        `Failed to send claim-resubmitted notification: ${err?.message}`,
      );
    }
  }

  private async notifyCancelled(claim: Claim): Promise<void> {
    try {
      const user = await this.employeeUser(claim.employeeId);
      if (!user) return;
      const title = 'Claim cancelled';
      const body = `Your claim for ${claim.claimedAmount} ${claim.currency} has been cancelled.`;
      await this.notifications.createForUser(
        user.id,
        title,
        body,
        NotificationType.CLAIM,
      );
    } catch (err: any) {
      this.logger.error(
        `Failed to send claim-cancelled notification: ${err?.message}`,
      );
    }
  }

  private async notifySettled(claim: Claim): Promise<void> {
    try {
      const user = await this.employeeUser(claim.employeeId);
      if (!user) return;
      const settled = [ClaimStatus.REIMBURSED, ClaimStatus.SETTLED].includes(
        claim.status,
      );
      const title = settled
        ? claim.status === ClaimStatus.REIMBURSED
          ? 'Claim reimbursed'
          : 'Benefit settled'
        : 'Payment processing';
      const body = settled
        ? `${claim.approvedAmount} ${claim.currency} has been ${claim.status === ClaimStatus.REIMBURSED ? 'reimbursed to you' : 'settled via payroll'}.`
        : `Payment for your claim (${claim.approvedAmount} ${claim.currency}) is now processing.`;
      await this.notifications.createForUser(
        user.id,
        title,
        body,
        NotificationType.CLAIM,
      );
      if (user.email) await this.mail.send(user.email, title, body);
    } catch (err: any) {
      this.logger.error(
        `Failed to send claim-settled notification: ${err?.message}`,
      );
    }
  }
}
