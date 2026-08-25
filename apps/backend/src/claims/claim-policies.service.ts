import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { ClaimPolicy } from './entities/claim-policy.entity';
import { CreateClaimPolicyDto } from './dto/create-claim-policy.dto';
import { PolicyResolutionService } from './policy-resolution.service';

@Injectable()
export class ClaimPoliciesService {
  constructor(
    @InjectRepository(ClaimPolicy)
    private readonly policyRepo: Repository<ClaimPolicy>,
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly policyResolution: PolicyResolutionService,
  ) {}

  findByCategory(categoryId: string): Promise<ClaimPolicy[]> {
    return this.policyRepo.find({
      where: { categoryId },
      order: { version: 'DESC' },
    });
  }

  async findOne(id: string): Promise<ClaimPolicy> {
    const policy = await this.policyRepo.findOne({
      where: { id },
      relations: { category: true, approvalWorkflow: true },
    });
    if (!policy) throw new NotFoundException('Claim policy not found');
    return policy;
  }

  /**
   * Create a new policy version for a category. Locks the category's existing
   * active policies inside a transaction and rejects the write if the new
   * date range would overlap any of them — there must only ever be one
   * applicable policy for any given expense date.
   */
  async create(
    dto: CreateClaimPolicyDto,
    createdBy: string,
  ): Promise<ClaimPolicy> {
    const effectiveFrom = new Date(dto.effectiveFrom);
    const effectiveTo = dto.effectiveTo ? new Date(dto.effectiveTo) : null;
    if (effectiveTo && effectiveTo < effectiveFrom) {
      throw new BadRequestException(
        'effectiveTo cannot be before effectiveFrom.',
      );
    }

    return this.dataSource.transaction(async (manager) => {
      const repo = manager.getRepository(ClaimPolicy);

      // A row lock on "existing active policies" locks nothing when a
      // category has zero of them yet — two concurrent "create the first
      // policy version" calls would both see an empty set, both pass the
      // overlap check, and both insert an overlapping version 1. A Postgres
      // advisory lock keyed by the category id has no such gap: it's held
      // for the category itself, not for rows that may not exist, so a
      // second concurrent call for the same category blocks here until the
      // first transaction commits or rolls back.
      await manager.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
        dto.categoryId,
      ]);

      const existing = await repo
        .createQueryBuilder('p')
        .setLock('pessimistic_write')
        .where('p.categoryId = :categoryId', { categoryId: dto.categoryId })
        .andWhere('p.active = true')
        .getMany();

      const overlap = existing.find((p) =>
        this.policyResolution.rangesOverlap(
          effectiveFrom,
          effectiveTo,
          new Date(p.effectiveFrom),
          p.effectiveTo ? new Date(p.effectiveTo) : null,
        ),
      );
      if (overlap) {
        throw new BadRequestException(
          `This date range overlaps existing policy version ${overlap.version} (${overlap.effectiveFrom} - ${overlap.effectiveTo ?? 'open'}). Only one policy may be active for a category on any given date.`,
        );
      }

      const nextVersion =
        existing.reduce((max, p) => Math.max(max, p.version), 0) + 1;
      const policy = repo.create({
        categoryId: dto.categoryId,
        effectiveFrom,
        effectiveTo,
        financialTreatment: dto.financialTreatment,
        ctcImpact: dto.ctcImpact,
        payrollTreatment: dto.payrollTreatment,
        eligibilityRules: dto.eligibilityRules ?? null,
        amountLimit:
          dto.amountLimit !== undefined ? dto.amountLimit.toFixed(2) : null,
        frequencyLimit: dto.frequencyLimit ?? null,
        limitResetCycle: dto.limitResetCycle ?? null,
        limitResetBasis: dto.limitResetBasis ?? null,
        receiptRequired: dto.receiptRequired ?? false,
        requiredFields: dto.requiredFields ?? [],
        duplicateRules: dto.duplicateRules ?? null,
        reserveBenefitBalance: dto.reserveBenefitBalance ?? false,
        approvalWorkflowId: dto.approvalWorkflowId,
        settlementType: dto.settlementType,
        version: nextVersion,
        createdBy,
      });
      return repo.save(policy);
    });
  }

  async deactivate(id: string): Promise<ClaimPolicy> {
    const policy = await this.findOne(id);
    policy.active = false;
    return this.policyRepo.save(policy);
  }
}
