import { MigrationInterface, QueryRunner } from 'typeorm';

export class Claims1787654116255 implements MigrationInterface {
  name = 'Claims1787654116255';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // New roles/notification type needed by the claims module. Postgres enum
    // values can't be dropped, so down() leaves these in place (same
    // trade-off already accepted by the OnboardNotify migration).
    await queryRunner.query(
      `ALTER TYPE "public"."users_role_enum" ADD VALUE IF NOT EXISTS 'finance'`,
    );
    await queryRunner.query(
      `ALTER TYPE "public"."notifications_type_enum" ADD VALUE IF NOT EXISTS 'claim'`,
    );

    // claim_categories
    await queryRunner.query(
      `CREATE TYPE "public"."claim_categories_group_enum" AS ENUM('business_expense', 'compensation_benefit')`,
    );
    await queryRunner.query(
      `CREATE TABLE "claim_categories" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "code" character varying NOT NULL, "name" character varying NOT NULL, "description" text, "group" "public"."claim_categories_group_enum" NOT NULL, "active" boolean NOT NULL DEFAULT true, "createdAt" TIMESTAMP NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP NOT NULL DEFAULT now(), CONSTRAINT "PK_claim_categories" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "IDX_claim_categories_code" ON "claim_categories" ("code")`,
    );

    // claim_approval_workflows
    await queryRunner.query(
      `CREATE TABLE "claim_approval_workflows" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "name" character varying NOT NULL, "description" text, "steps" jsonb NOT NULL, "active" boolean NOT NULL DEFAULT true, "createdAt" TIMESTAMP NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP NOT NULL DEFAULT now(), CONSTRAINT "PK_claim_approval_workflows" PRIMARY KEY ("id"))`,
    );

    // claim_policies
    await queryRunner.query(
      `CREATE TYPE "public"."claim_policies_financialtreatment_enum" AS ENUM('BUSINESS_EXPENSE', 'COMPENSATION_BENEFIT')`,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."claim_policies_ctcimpact_enum" AS ENUM('OUTSIDE_CTC', 'CONFIGURED_BY_PAYROLL')`,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."claim_policies_payrolltreatment_enum" AS ENUM('REIMBURSEMENT', 'PAYROLL_COMPONENT')`,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."claim_policies_limitresetcycle_enum" AS ENUM('MONTHLY', 'QUARTERLY', 'ANNUAL')`,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."claim_policies_limitresetbasis_enum" AS ENUM('CALENDAR_YEAR', 'FISCAL_YEAR', 'JOIN_ANNIVERSARY')`,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."claim_policies_settlementtype_enum" AS ENUM('REIMBURSEMENT', 'PAYROLL_SETTLEMENT')`,
    );
    await queryRunner.query(
      `CREATE TABLE "claim_policies" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "categoryId" uuid NOT NULL, "version" integer NOT NULL, "effectiveFrom" date NOT NULL, "effectiveTo" date, "financialTreatment" "public"."claim_policies_financialtreatment_enum" NOT NULL, "ctcImpact" "public"."claim_policies_ctcimpact_enum" NOT NULL, "payrollTreatment" "public"."claim_policies_payrolltreatment_enum" NOT NULL, "eligibilityRules" jsonb, "amountLimit" numeric(12,2), "frequencyLimit" jsonb, "limitResetCycle" "public"."claim_policies_limitresetcycle_enum", "limitResetBasis" "public"."claim_policies_limitresetbasis_enum", "receiptRequired" boolean NOT NULL DEFAULT false, "requiredFields" jsonb NOT NULL DEFAULT '[]', "duplicateRules" jsonb, "reserveBenefitBalance" boolean NOT NULL DEFAULT false, "approvalWorkflowId" uuid NOT NULL, "settlementType" "public"."claim_policies_settlementtype_enum" NOT NULL, "active" boolean NOT NULL DEFAULT true, "createdBy" character varying NOT NULL, "createdAt" TIMESTAMP NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP NOT NULL DEFAULT now(), CONSTRAINT "PK_claim_policies" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_claim_policies_category" ON "claim_policies" ("categoryId")`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_claim_policies_workflow" ON "claim_policies" ("approvalWorkflowId")`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_claim_policy_category_effective" ON "claim_policies" ("categoryId", "effectiveFrom", "effectiveTo")`,
    );
    await queryRunner.query(
      `ALTER TABLE "claim_policies" ADD CONSTRAINT "FK_claim_policies_category" FOREIGN KEY ("categoryId") REFERENCES "claim_categories"("id")`,
    );
    await queryRunner.query(
      `ALTER TABLE "claim_policies" ADD CONSTRAINT "FK_claim_policies_workflow" FOREIGN KEY ("approvalWorkflowId") REFERENCES "claim_approval_workflows"("id")`,
    );

    // benefit_balances
    await queryRunner.query(
      `CREATE TABLE "benefit_balances" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "employeeId" character varying NOT NULL, "categoryId" character varying NOT NULL, "policyId" character varying NOT NULL, "policyVersion" integer NOT NULL, "periodStart" date NOT NULL, "periodEnd" date NOT NULL, "limitAmount" numeric(12,2) NOT NULL, "consumedAmount" numeric(12,2) NOT NULL DEFAULT '0', "reservedAmount" numeric(12,2) NOT NULL DEFAULT '0', "currency" character varying NOT NULL DEFAULT 'INR', "createdAt" TIMESTAMP NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP NOT NULL DEFAULT now(), CONSTRAINT "PK_benefit_balances" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_benefit_balances_employee" ON "benefit_balances" ("employeeId")`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_benefit_balances_category" ON "benefit_balances" ("categoryId")`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "IDX_benefit_balance_employee_category_period" ON "benefit_balances" ("employeeId", "categoryId", "periodStart", "periodEnd")`,
    );

    // claims
    await queryRunner.query(
      `CREATE TYPE "public"."claims_status_enum" AS ENUM('DRAFT', 'SUBMITTED', 'MANAGER_REVIEW', 'MANAGER_APPROVED', 'FINANCE_REVIEW', 'HR_REVIEW', 'PAYROLL_REVIEW', 'REVISION_REQUIRED', 'RESUBMITTED', 'APPROVED', 'PARTIALLY_APPROVED', 'REJECTED', 'CANCELLED', 'PAYMENT_PENDING', 'PAYMENT_PROCESSING', 'REIMBURSED', 'PAYROLL_PENDING', 'PAYROLL_PROCESSING', 'SETTLED')`,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."claims_financialtreatmentsnapshot_enum" AS ENUM('BUSINESS_EXPENSE', 'COMPENSATION_BENEFIT')`,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."claims_ctcimpactsnapshot_enum" AS ENUM('OUTSIDE_CTC', 'CONFIGURED_BY_PAYROLL')`,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."claims_payrolltreatmentsnapshot_enum" AS ENUM('REIMBURSEMENT', 'PAYROLL_COMPONENT')`,
    );
    await queryRunner.query(
      `CREATE TABLE "claims" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "employeeId" character varying NOT NULL, "categoryId" character varying NOT NULL, "policyId" character varying, "policyVersion" integer, "claimedAmount" numeric(12,2) NOT NULL, "approvedAmount" numeric(12,2), "rejectedAmount" numeric(12,2), "currency" character varying NOT NULL DEFAULT 'INR', "baseCurrency" character varying NOT NULL DEFAULT 'INR', "baseAmount" numeric(12,2), "fxRate" numeric(12,6) NOT NULL DEFAULT '1', "fxRateDate" date, "expenseDate" date NOT NULL, "businessPurpose" text, "notes" text, "fields" jsonb, "financialTreatmentSnapshot" "public"."claims_financialtreatmentsnapshot_enum", "ctcImpactSnapshot" "public"."claims_ctcimpactsnapshot_enum", "payrollTreatmentSnapshot" "public"."claims_payrolltreatmentsnapshot_enum", "policySnapshot" jsonb, "status" "public"."claims_status_enum" NOT NULL DEFAULT 'DRAFT', "currentStepOrder" integer NOT NULL DEFAULT '0', "benefitBalanceId" character varying, "reservedAmount" numeric(12,2), "revisionReason" text, "adjustmentReason" text, "cancelledBy" character varying, "cancelReason" text, "submittedAt" TIMESTAMP, "approvedAt" TIMESTAMP, "settledAt" TIMESTAMP, "createdAt" TIMESTAMP NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP NOT NULL DEFAULT now(), CONSTRAINT "PK_claims" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_claims_employee" ON "claims" ("employeeId")`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_claims_category" ON "claims" ("categoryId")`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_claim_employee_status" ON "claims" ("employeeId", "status")`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_claim_expense_date" ON "claims" ("expenseDate")`,
    );

    // claim_receipts
    await queryRunner.query(
      `CREATE TABLE "claim_receipts" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "claimId" character varying NOT NULL, "fileUrl" character varying NOT NULL, "fileName" character varying NOT NULL, "fileType" character varying, "fileHash" character varying, "uploadedBy" character varying NOT NULL, "uploadedAt" TIMESTAMP NOT NULL DEFAULT now(), CONSTRAINT "PK_claim_receipts" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_claim_receipts_claim" ON "claim_receipts" ("claimId")`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_claim_receipts_hash" ON "claim_receipts" ("fileHash")`,
    );

    // claim_approvals
    await queryRunner.query(
      `CREATE TYPE "public"."claim_approvals_approvertype_enum" AS ENUM('REPORTING_MANAGER', 'DEPARTMENT_MANAGER', 'HR', 'FINANCE', 'PAYROLL', 'PROJECT_MANAGER', 'SPECIFIC_USER', 'ROLE_BASED', 'ADMIN')`,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."claim_approvals_action_enum" AS ENUM('APPROVED', 'REJECTED', 'REVISION_REQUESTED', 'PARTIALLY_APPROVED', 'WITHDRAWN', 'CANCELLED')`,
    );
    await queryRunner.query(
      `CREATE TABLE "claim_approvals" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "claimId" character varying NOT NULL, "workflowStep" integer NOT NULL, "approverType" "public"."claim_approvals_approvertype_enum" NOT NULL, "approverId" character varying, "action" "public"."claim_approvals_action_enum", "comments" text, "approvedAmount" numeric(12,2), "isAdminEscalation" boolean NOT NULL DEFAULT false, "actionAt" TIMESTAMP, "createdAt" TIMESTAMP NOT NULL DEFAULT now(), CONSTRAINT "PK_claim_approvals" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_claim_approvals_claim" ON "claim_approvals" ("claimId")`,
    );

    // settlements
    await queryRunner.query(
      `CREATE TYPE "public"."settlements_settlementtype_enum" AS ENUM('REIMBURSEMENT', 'PAYROLL_SETTLEMENT')`,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."settlements_status_enum" AS ENUM('PENDING', 'PROCESSING', 'COMPLETED')`,
    );
    await queryRunner.query(
      `CREATE TABLE "settlements" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "claimId" character varying NOT NULL, "amount" numeric(12,2) NOT NULL, "settlementType" "public"."settlements_settlementtype_enum" NOT NULL, "status" "public"."settlements_status_enum" NOT NULL DEFAULT 'PENDING', "paymentDate" date, "paymentReference" character varying, "paymentMethod" character varying, "createdAt" TIMESTAMP NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP NOT NULL DEFAULT now(), CONSTRAINT "PK_settlements" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_settlements_claim" ON "settlements" ("claimId")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "settlements"`);
    await queryRunner.query(`DROP TYPE "public"."settlements_status_enum"`);
    await queryRunner.query(
      `DROP TYPE "public"."settlements_settlementtype_enum"`,
    );

    await queryRunner.query(`DROP TABLE "claim_approvals"`);
    await queryRunner.query(`DROP TYPE "public"."claim_approvals_action_enum"`);
    await queryRunner.query(
      `DROP TYPE "public"."claim_approvals_approvertype_enum"`,
    );

    await queryRunner.query(`DROP TABLE "claim_receipts"`);

    await queryRunner.query(`DROP TABLE "claims"`);
    await queryRunner.query(
      `DROP TYPE "public"."claims_payrolltreatmentsnapshot_enum"`,
    );
    await queryRunner.query(
      `DROP TYPE "public"."claims_ctcimpactsnapshot_enum"`,
    );
    await queryRunner.query(
      `DROP TYPE "public"."claims_financialtreatmentsnapshot_enum"`,
    );
    await queryRunner.query(`DROP TYPE "public"."claims_status_enum"`);

    await queryRunner.query(`DROP TABLE "benefit_balances"`);

    await queryRunner.query(
      `ALTER TABLE "claim_policies" DROP CONSTRAINT "FK_claim_policies_workflow"`,
    );
    await queryRunner.query(
      `ALTER TABLE "claim_policies" DROP CONSTRAINT "FK_claim_policies_category"`,
    );
    await queryRunner.query(`DROP TABLE "claim_policies"`);
    await queryRunner.query(
      `DROP TYPE "public"."claim_policies_settlementtype_enum"`,
    );
    await queryRunner.query(
      `DROP TYPE "public"."claim_policies_limitresetbasis_enum"`,
    );
    await queryRunner.query(
      `DROP TYPE "public"."claim_policies_limitresetcycle_enum"`,
    );
    await queryRunner.query(
      `DROP TYPE "public"."claim_policies_payrolltreatment_enum"`,
    );
    await queryRunner.query(
      `DROP TYPE "public"."claim_policies_ctcimpact_enum"`,
    );
    await queryRunner.query(
      `DROP TYPE "public"."claim_policies_financialtreatment_enum"`,
    );

    await queryRunner.query(`DROP TABLE "claim_approval_workflows"`);

    await queryRunner.query(`DROP TABLE "claim_categories"`);
    await queryRunner.query(`DROP TYPE "public"."claim_categories_group_enum"`);

    // 'finance' and 'claim' enum values are left in place — Postgres cannot
    // drop a single enum value (see the OnboardNotify migration for the same
    // trade-off with 'onboard_submitted'/'onboard_routed').
  }
}
