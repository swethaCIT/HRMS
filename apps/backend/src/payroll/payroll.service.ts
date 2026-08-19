import {
  Injectable,
  NotFoundException,
  ConflictException,
  BadRequestException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Payroll, PayrollStatus } from './entities/payroll.entity';
import { clampPaging } from '../common/utils/pagination';
import { isUniqueViolation } from '../common/utils/errors';

/**
 * Salary structure. Named constants rather than literals inline: these are the
 * numbers the payslip is built from, and a silent edit to one of them changes
 * everyone's pay. payroll.spec.ts pins all three.
 */
export const ALLOWANCE_RATE = 0.2;
export const DEDUCTION_RATE = 0.05;
export const TAX_RATE = 0.1;

/** decimal(10,2) tops out here; past it Postgres raises a numeric overflow. */
const MAX_STORABLE = 99_999_999.99;

const toPaise = (rupees: number): number => Math.round(rupees * 100);
const toRupees = (paise: number): number => paise / 100;

export interface PayrollBreakdown {
  basicSalary: number;
  allowances: number;
  deductions: number;
  tax: number;
  netSalary: number;
}

/**
 * The payslip arithmetic, in integer paise.
 *
 * Done this way because the previous version multiplied rupee floats directly,
 * and 0.2 has no exact binary representation: a basic of 33333.33 produced
 * allowances of 6666.666000000001 and a net of 34499.996549999996. The columns
 * are decimal(10,2), so Postgres rounded those on write while `save()` returned
 * the unrounded instance — the API response and the stored row disagreed on
 * what the employee was paid.
 *
 * Rounding each component to paise before deriving the net also makes the
 * payslip internally consistent: net is exactly basic + allowances - deductions
 * - tax using the same values that are stored and displayed, rather than a
 * separately-rounded figure that need not match its own line items.
 *
 * Tax is charged on basic + allowances - deductions, not on basic alone.
 */
export function computePayrollBreakdown(basicSalary: number): PayrollBreakdown {
  const basic = toPaise(basicSalary);
  const allowances = Math.round(basic * ALLOWANCE_RATE);
  const deductions = Math.round(basic * DEDUCTION_RATE);
  const tax = Math.round((basic + allowances - deductions) * TAX_RATE);
  const netSalary = basic + allowances - deductions - tax;

  return {
    basicSalary: toRupees(basic),
    allowances: toRupees(allowances),
    deductions: toRupees(deductions),
    tax: toRupees(tax),
    netSalary: toRupees(netSalary),
  };
}

@Injectable()
export class PayrollService {
  constructor(
    @InjectRepository(Payroll)
    private readonly payrollRepo: Repository<Payroll>,
  ) {}

  async generate(
    employeeId: string,
    month: number,
    year: number,
    basicSalary: number,
  ): Promise<Payroll> {
    const breakdown = computePayrollBreakdown(basicSalary);

    // Checked here rather than left to Postgres: a numeric overflow surfaces as
    // an unhandled 500, which tells HR the server is broken instead of that the
    // figure they typed is out of range.
    if (breakdown.netSalary > MAX_STORABLE) {
      throw new BadRequestException(
        `A basic salary of ${basicSalary} produces a net of ${breakdown.netSalary}, which exceeds the maximum this system stores (${MAX_STORABLE}).`,
      );
    }

    const payroll = this.payrollRepo.create({
      employee: { id: employeeId },
      month,
      year,
      ...breakdown,
    });

    try {
      return await this.payrollRepo.save(payroll);
    } catch (err: unknown) {
      // uq_payroll_employee_period stops a second payslip for the same period.
      // Without this the violation escaped as an unhandled 500, which reads as
      // "the server is broken" rather than "that payslip already exists" — and
      // re-running a payroll batch is exactly when this happens.
      if (isUniqueViolation(err)) {
        throw new ConflictException(
          `A payslip for ${String(month).padStart(2, '0')}/${year} already exists for this employee.`,
        );
      }
      throw err;
    }
  }

  async findByEmployee(employeeId: string): Promise<Payroll[]> {
    return this.payrollRepo.find({
      where: { employee: { id: employeeId } },
      order: { year: 'DESC', month: 'DESC' },
    });
  }

  /** Org-wide payroll, bounded — grows by headcount × 12 every year. */
  async findAll(limit?: number, offset?: number): Promise<Payroll[]> {
    const { take, skip } = clampPaging(limit, offset);
    return this.payrollRepo.find({
      relations: { employee: true },
      order: { year: 'DESC', month: 'DESC' },
      take,
      skip,
    });
  }

  async markAsPaid(id: string): Promise<Payroll> {
    const payroll = await this.payrollRepo.findOne({ where: { id } });
    if (!payroll) throw new NotFoundException('Payroll not found');
    // Idempotent. Re-running a payroll batch used to overwrite `paymentDate`
    // with today's date, silently rewriting when the employee was actually paid
    // — the one field on a payslip you may later have to prove.
    if (payroll.status === PayrollStatus.PAID) return payroll;
    payroll.status = PayrollStatus.PAID;
    payroll.paymentDate = new Date();
    return this.payrollRepo.save(payroll);
  }
}
