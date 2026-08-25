import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import { BenefitBalance } from './entities/benefit-balance.entity';
import { ClaimPolicy } from './entities/claim-policy.entity';
import { LimitResetBasis, LimitResetCycle } from './entities/claim.enums';

/**
 * The persistent, atomic benefit-balance engine. Available is always read
 * straight off a BenefitBalance row (limit - consumed - reserved) — never
 * recomputed by scanning historical claims — and every mutation runs inside
 * a DataSource transaction with a `pessimistic_write` row lock, so two
 * concurrent submissions against the same period can never both succeed past
 * the same available amount.
 *
 * Every public method optionally accepts an already-open `manager`. Callers
 * that need the balance mutation to be part of a larger atomic unit (e.g.
 * ClaimsService locking the Claim row and mutating BenefitBalance in the same
 * transaction) pass their transaction's manager; callers with no surrounding
 * transaction (or tests) may omit it and one is opened here. This avoids
 * nested/independent transactions racing against the caller's own lock.
 */
@Injectable()
export class BenefitBalanceService {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  /**
   * The reset-cycle window (start/end, inclusive) that `on` falls into, given
   * the policy's cycle/basis. JOIN_ANNIVERSARY needs the employee's
   * dateOfJoining; falls back to CALENDAR_YEAR if it's missing so a claim is
   * never blocked by absent HR data.
   */
  computePeriod(
    policy: Pick<ClaimPolicy, 'limitResetCycle' | 'limitResetBasis'>,
    on: Date,
    joinDate?: Date | null,
  ): { start: Date; end: Date } {
    const cycle = policy.limitResetCycle ?? LimitResetCycle.ANNUAL;
    const basis = policy.limitResetBasis ?? LimitResetBasis.CALENDAR_YEAR;
    const date = new Date(on);

    if (cycle === LimitResetCycle.MONTHLY) {
      const start = new Date(
        Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1),
      );
      const end = new Date(
        Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0),
      );
      return { start, end };
    }

    if (cycle === LimitResetCycle.QUARTERLY) {
      const q = Math.floor(date.getUTCMonth() / 3);
      const start = new Date(Date.UTC(date.getUTCFullYear(), q * 3, 1));
      const end = new Date(Date.UTC(date.getUTCFullYear(), q * 3 + 3, 0));
      return { start, end };
    }

    // ANNUAL
    if (basis === LimitResetBasis.FISCAL_YEAR) {
      // Indian payroll default: April 1 -> March 31.
      const fyStartYear =
        date.getUTCMonth() >= 3
          ? date.getUTCFullYear()
          : date.getUTCFullYear() - 1;
      return {
        start: new Date(Date.UTC(fyStartYear, 3, 1)),
        end: new Date(Date.UTC(fyStartYear + 1, 2, 31)),
      };
    }

    if (basis === LimitResetBasis.JOIN_ANNIVERSARY && joinDate) {
      const join = new Date(joinDate);
      let anniversaryYear = date.getUTCFullYear();
      const thisYearAnniversary = new Date(
        Date.UTC(anniversaryYear, join.getUTCMonth(), join.getUTCDate()),
      );
      if (date < thisYearAnniversary) anniversaryYear -= 1;
      const start = new Date(
        Date.UTC(anniversaryYear, join.getUTCMonth(), join.getUTCDate()),
      );
      const end = new Date(
        Date.UTC(
          anniversaryYear + 1,
          join.getUTCMonth(),
          join.getUTCDate() - 1,
        ),
      );
      return { start, end };
    }

    // CALENDAR_YEAR (also the JOIN_ANNIVERSARY fallback when joinDate is unknown)
    return {
      start: new Date(Date.UTC(date.getUTCFullYear(), 0, 1)),
      end: new Date(Date.UTC(date.getUTCFullYear(), 11, 31)),
    };
  }

  /** Run `work` inside `manager` if given, otherwise open a new transaction for it. */
  private withManager<T>(
    manager: EntityManager | undefined,
    work: (m: EntityManager) => Promise<T>,
  ): Promise<T> {
    if (manager) return work(manager);
    return this.dataSource.transaction(work);
  }

  /**
   * Row-locked fetch-or-create for one employee/category/period. Must run
   * inside a transaction (the caller's `manager`) so the lock is held for the
   * whole read-modify-write. `ON CONFLICT DO NOTHING` + a locked re-select
   * avoids a race between two transactions both trying to create the same
   * period's row for the first time.
   */
  private async lockOrCreate(
    manager: EntityManager,
    employeeId: string,
    categoryId: string,
    policy: Pick<ClaimPolicy, 'id' | 'version' | 'amountLimit'>,
    period: { start: Date; end: Date },
  ): Promise<BenefitBalance> {
    const repo = manager.getRepository(BenefitBalance);

    await repo
      .createQueryBuilder()
      .insert()
      .values({
        employeeId,
        categoryId,
        policyId: policy.id,
        policyVersion: policy.version,
        periodStart: period.start,
        periodEnd: period.end,
        limitAmount: policy.amountLimit ?? '0',
        consumedAmount: '0',
        reservedAmount: '0',
        currency: 'INR',
      })
      .orIgnore()
      .execute();

    const balance = await repo.findOne({
      where: {
        employeeId,
        categoryId,
        periodStart: period.start,
        periodEnd: period.end,
      },
      lock: { mode: 'pessimistic_write' },
    });
    if (!balance) {
      throw new Error('Failed to acquire the benefit balance row.');
    }
    return balance;
  }

  /** Reserve `amount` against the employee's balance for this policy/expense date. Throws if it would exceed the available balance. */
  async reserve(
    params: {
      employeeId: string;
      categoryId: string;
      policy: ClaimPolicy;
      expenseDate: Date;
      joinDate?: Date | null;
      amount: number;
    },
    manager?: EntityManager,
  ): Promise<BenefitBalance> {
    return this.withManager(manager, async (m) => {
      const period = this.computePeriod(
        params.policy,
        params.expenseDate,
        params.joinDate,
      );
      const balance = await this.lockOrCreate(
        m,
        params.employeeId,
        params.categoryId,
        params.policy,
        period,
      );
      const available =
        Number(balance.limitAmount) -
        Number(balance.consumedAmount) -
        Number(balance.reservedAmount);
      if (params.amount > available + 1e-9) {
        throw new BadRequestException(
          `This claim exceeds the available benefit balance (available: ${available.toFixed(2)}, requested: ${params.amount.toFixed(2)}).`,
        );
      }
      balance.reservedAmount = (
        Number(balance.reservedAmount) + params.amount
      ).toFixed(2);
      return m.getRepository(BenefitBalance).save(balance);
    });
  }

  /** REJECTED / CANCELLED: fully release a reservation, floored at 0. */
  async release(
    balanceId: string,
    amount: number,
    manager?: EntityManager,
  ): Promise<void> {
    if (amount <= 0) return;
    await this.withManager(manager, async (m) => {
      const repo = m.getRepository(BenefitBalance);
      const balance = await repo.findOne({
        where: { id: balanceId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!balance) return;
      balance.reservedAmount = Math.max(
        0,
        Number(balance.reservedAmount) - amount,
      ).toFixed(2);
      await repo.save(balance);
    });
  }

  /** APPROVED / PARTIALLY_APPROVED: release the full reservation and consume only the approved amount. */
  async approveConsume(
    balanceId: string,
    reservedAmount: number,
    approvedAmount: number,
    manager?: EntityManager,
  ): Promise<void> {
    await this.withManager(manager, async (m) => {
      const repo = m.getRepository(BenefitBalance);
      const balance = await repo.findOne({
        where: { id: balanceId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!balance) return;
      balance.reservedAmount = Math.max(
        0,
        Number(balance.reservedAmount) - reservedAmount,
      ).toFixed(2);
      balance.consumedAmount = (
        Number(balance.consumedAmount) + approvedAmount
      ).toFixed(2);
      await repo.save(balance);
    });
  }

  /**
   * Revision amount change: atomically move the reservation from oldAmount to
   * newAmount. An increase is checked against what's available (excluding
   * this claim's own current hold) and blocked if insufficient.
   */
  async adjustReservation(
    balanceId: string,
    oldAmount: number,
    newAmount: number,
    manager?: EntityManager,
  ): Promise<void> {
    await this.withManager(manager, async (m) => {
      const repo = m.getRepository(BenefitBalance);
      const balance = await repo.findOne({
        where: { id: balanceId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!balance) throw new NotFoundException('Benefit balance not found.');
      const reservedWithoutThis = Number(balance.reservedAmount) - oldAmount;
      const available =
        Number(balance.limitAmount) -
        Number(balance.consumedAmount) -
        reservedWithoutThis;
      if (newAmount > available + 1e-9) {
        throw new BadRequestException(
          `Increasing this claim to ${newAmount.toFixed(2)} exceeds the available benefit balance (available: ${available.toFixed(2)}).`,
        );
      }
      balance.reservedAmount = (reservedWithoutThis + newAmount).toFixed(2);
      await repo.save(balance);
    });
  }
}
