import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { ClaimPolicy } from './entities/claim-policy.entity';

/**
 * "How should this category be handled during this period?" — resolved by
 * expense date, never by submission date. A draft never locks a policy;
 * resolve() is only meant to be called at submission time (or for a
 * read-only preview), after which the caller snapshots the result onto the
 * Claim and it must never be re-resolved for that claim again.
 */
@Injectable()
export class PolicyResolutionService {
  constructor(
    @InjectRepository(ClaimPolicy)
    private readonly policyRepo: Repository<ClaimPolicy>,
  ) {}

  /** The one policy active for a category on a given expense date, or null if none covers it. */
  async resolve(
    categoryId: string,
    expenseDate: Date,
  ): Promise<ClaimPolicy | null> {
    const policies = await this.policyRepo.find({
      where: { categoryId, active: true },
      relations: { approvalWorkflow: true, category: true },
    });
    return policies.find((p) => this.covers(p, expenseDate)) ?? null;
  }

  covers(
    policy: Pick<ClaimPolicy, 'effectiveFrom' | 'effectiveTo'>,
    date: Date,
  ): boolean {
    const from = new Date(policy.effectiveFrom);
    const to = policy.effectiveTo ? new Date(policy.effectiveTo) : null;
    const d = new Date(date);
    return d >= from && (!to || d <= to);
  }

  /**
   * True when two [from,to] ranges (either end nullable/open) share any date.
   * Used when creating/activating a policy version so two active versions of
   * the same category can never both cover the same expense date.
   */
  rangesOverlap(
    aFrom: Date,
    aTo: Date | null,
    bFrom: Date,
    bTo: Date | null,
  ): boolean {
    const FAR_FUTURE = new Date('9999-12-31');
    const aEnd = aTo ?? FAR_FUTURE;
    const bEnd = bTo ?? FAR_FUTURE;
    return aFrom <= bEnd && bFrom <= aEnd;
  }
}
