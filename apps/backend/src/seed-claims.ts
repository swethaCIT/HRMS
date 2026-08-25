/**
 * Claims & Expense Reimbursement demo data — a Finance user, the initial
 * category lists, two approval workflows (Manager -> Finance for business
 * expenses, Manager -> HR for benefits), and one active policy per category.
 *
 * Run with:  npm run seed:claims --workspace=apps/backend
 * Idempotent: categories are keyed by code, workflows by name, users by email;
 * re-running does not duplicate them or create a second active policy version.
 */
import 'reflect-metadata';
import * as dotenv from 'dotenv';
import * as bcrypt from 'bcrypt';
import { DataSource } from 'typeorm';

import { User, UserRole } from './users/entities/user.entity';
import {
  Employee,
  EmploymentType,
  EmploymentStatus,
} from './employees/entities/employee.entity';
import {
  ClaimCategory,
  CategoryGroup,
} from './claims/entities/claim-category.entity';
import { ClaimApprovalWorkflow } from './claims/entities/claim-approval-workflow.entity';
import { ClaimPolicy } from './claims/entities/claim-policy.entity';
import {
  ApproverType,
  ClaimStatus,
  CtcImpact,
  FinancialTreatment,
  LimitResetBasis,
  LimitResetCycle,
  PayrollTreatment,
  SettlementType,
} from './claims/entities/claim.enums';

dotenv.config();

const PASSWORD = 'Admin@123';

const BUSINESS_CATEGORIES = [
  'Business Travel',
  'Accommodation',
  'Transportation',
  'Fuel & Mileage',
  'Parking & Tolls',
  'Meals & Food',
  'Client Entertainment',
  'Work Equipment',
  'Office Supplies',
  'Software & Subscriptions',
  'Events & Conferences',
  'Professional Fees',
  'Visa & Travel Documents',
  'Relocation',
  'Other Business Expense',
];

const BENEFIT_CATEGORIES = [
  'Internet & Mobile',
  'Medical & Wellness',
  'Learning & Certification',
  'Communication Allowance',
  'Work From Home Allowance',
  'Transport Allowance',
  'Meal/Food Allowance',
  'Other Employee Benefits',
];

// Per-category overrides on top of the group default (see DEFAULTS below) —
// only where the spec's worked examples call for a specific number.
const AMOUNT_LIMIT_OVERRIDES: Record<string, number> = {
  'Business Travel': 50_000,
  'Internet & Mobile': 24_000,
};

function slug(name: string): string {
  return name
    .toLowerCase()
    .replace(/&/g, 'and')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

async function main() {
  const url = process.env.DATABASE_URL;
  const entities = [
    User,
    Employee,
    ClaimCategory,
    ClaimApprovalWorkflow,
    ClaimPolicy,
  ];

  const ds = url
    ? new DataSource({
        type: 'postgres',
        url,
        ssl: { rejectUnauthorized: false },
        entities,
        synchronize: true,
      })
    : new DataSource({
        type: 'postgres',
        host: process.env.DB_HOST || 'localhost',
        port: Number(process.env.DB_PORT) || 5432,
        username: process.env.DB_USERNAME || 'hrms_user',
        password: process.env.DB_PASSWORD || 'hrms_password',
        database: process.env.DB_NAME || 'hrms_db',
        entities,
        synchronize: true,
      });

  await ds.initialize();
  console.log('✅ Connected + schema synced');

  const userRepo = ds.getRepository(User);
  const employeeRepo = ds.getRepository(Employee);
  const categoryRepo = ds.getRepository(ClaimCategory);
  const workflowRepo = ds.getRepository(ClaimApprovalWorkflow);
  const policyRepo = ds.getRepository(ClaimPolicy);

  /* ── Finance user (no seed.ts equivalent exists — FINANCE is new) ── */
  const hashed = await bcrypt.hash(PASSWORD, 10);
  let financeUser = await userRepo.findOne({
    where: { email: 'finance@hrms.com' },
  });
  if (!financeUser) {
    financeUser = await userRepo.save(
      userRepo.create({
        email: 'finance@hrms.com',
        password: hashed,
        role: UserRole.FINANCE,
        isActive: true,
      }),
    );
    console.log('✅ user finance@hrms.com');
  }
  let financeEmployee = await employeeRepo.findOne({
    where: { employeeId: 'EMP-FIN-01' },
  });
  if (!financeEmployee) {
    financeEmployee = await employeeRepo.save(
      employeeRepo.create({
        user: financeUser,
        employeeId: 'EMP-FIN-01',
        firstName: 'Farah',
        lastName: 'Contractor',
        department: 'Finance',
        designation: 'Finance Manager',
        dateOfJoining: new Date('2023-01-15'),
        employmentType: EmploymentType.FULL_TIME,
        status: EmploymentStatus.ACTIVE,
      }),
    );
    console.log('   ↳ employee EMP-FIN-01 (Farah Contractor, Finance)');
  }

  const admin = await userRepo.findOne({ where: { email: 'admin@hrms.com' } });
  if (!admin)
    throw new Error('admin@hrms.com not found — run `npm run seed` first.');
  const adminId = admin.id;

  /* ── Approval workflows ── */
  async function upsertWorkflow(
    name: string,
    description: string,
    steps: ClaimApprovalWorkflow['steps'],
  ) {
    let wf = await workflowRepo.findOne({ where: { name } });
    if (!wf) {
      wf = await workflowRepo.save(
        workflowRepo.create({ name, description, steps }),
      );
      console.log(`✅ workflow "${name}"`);
    }
    return wf;
  }

  const managerFinance = await upsertWorkflow(
    'Manager -> Finance',
    'Business expense default route',
    [
      {
        order: 1,
        approverType: ApproverType.REPORTING_MANAGER,
        reviewStatus: ClaimStatus.MANAGER_REVIEW,
        approvedStatus: ClaimStatus.MANAGER_APPROVED,
      },
      {
        order: 2,
        approverType: ApproverType.FINANCE,
        role: UserRole.FINANCE,
        reviewStatus: ClaimStatus.FINANCE_REVIEW,
      },
    ],
  );

  const managerHr = await upsertWorkflow(
    'Manager -> HR',
    'Compensation/benefit default route',
    [
      {
        order: 1,
        approverType: ApproverType.REPORTING_MANAGER,
        reviewStatus: ClaimStatus.MANAGER_REVIEW,
        approvedStatus: ClaimStatus.MANAGER_APPROVED,
      },
      {
        order: 2,
        approverType: ApproverType.HR,
        role: UserRole.HR,
        reviewStatus: ClaimStatus.HR_REVIEW,
      },
    ],
  );

  /* ── Categories + one active policy each ── */
  async function upsertCategoryWithPolicy(
    name: string,
    group: CategoryGroup,
    financialTreatment: FinancialTreatment,
  ) {
    const code = slug(name);
    let category = await categoryRepo.findOne({ where: { code } });
    if (!category) {
      category = await categoryRepo.save(
        categoryRepo.create({ code, name, group, active: true }),
      );
      console.log(`✅ category "${name}" (${group})`);
    }

    const existingPolicy = await policyRepo.findOne({
      where: { categoryId: category.id, active: true },
    });
    if (existingPolicy) return;

    const isBusiness =
      financialTreatment === FinancialTreatment.BUSINESS_EXPENSE;
    const amountLimit =
      AMOUNT_LIMIT_OVERRIDES[name] ?? (isBusiness ? 25_000 : 12_000);

    await policyRepo.save(
      policyRepo.create({
        categoryId: category.id,
        version: 1,
        effectiveFrom: new Date('2024-01-01'),
        effectiveTo: null,
        financialTreatment,
        ctcImpact: isBusiness
          ? CtcImpact.OUTSIDE_CTC
          : CtcImpact.CONFIGURED_BY_PAYROLL,
        payrollTreatment: isBusiness
          ? PayrollTreatment.REIMBURSEMENT
          : PayrollTreatment.PAYROLL_COMPONENT,
        amountLimit: amountLimit.toFixed(2),
        limitResetCycle: isBusiness ? null : LimitResetCycle.ANNUAL,
        limitResetBasis: isBusiness ? null : LimitResetBasis.FISCAL_YEAR,
        receiptRequired: isBusiness,
        requiredFields: isBusiness ? ['businessPurpose'] : [],
        duplicateRules: isBusiness
          ? { matchOn: ['employee', 'category', 'expenseDate', 'amount'] }
          : { matchOn: ['employee', 'category', 'amount'], dateWindowDays: 0 },
        reserveBenefitBalance: !isBusiness,
        approvalWorkflowId: (isBusiness ? managerFinance : managerHr).id,
        settlementType: isBusiness
          ? SettlementType.REIMBURSEMENT
          : SettlementType.PAYROLL_SETTLEMENT,
        active: true,
        createdBy: adminId,
      }),
    );
    console.log(`   ↳ policy v1 for "${name}" (limit ${amountLimit})`);
  }

  for (const name of BUSINESS_CATEGORIES) {
    await upsertCategoryWithPolicy(
      name,
      CategoryGroup.BUSINESS_EXPENSE,
      FinancialTreatment.BUSINESS_EXPENSE,
    );
  }
  for (const name of BENEFIT_CATEGORIES) {
    await upsertCategoryWithPolicy(
      name,
      CategoryGroup.COMPENSATION_BENEFIT,
      FinancialTreatment.COMPENSATION_BENEFIT,
    );
  }

  console.log('🎉 Claims demo data ready.');
  await ds.destroy();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
