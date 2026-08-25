import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Expense reimbursement: the `finance` role, expense claims, their evidence,
 * the per-project finance roster that routes them, and the claim history.
 *
 * Timestamped 1786980000000, not 1786970000000: `DropOnboardingLoginVestiges`
 * already claims that value on the onboarding-portal branch and has been applied
 * to the shared database. TypeORM keys its migrations table on the class NAME,
 * so both would have run — but with an undefined order relative to each other,
 * which is exactly the ambiguity the CI schema-drift gate exists to catch.
 *
 * The role is added to the EXISTING `users_role_enum` rather than a new type.
 * Postgres allows adding a value to an enum in place, and rewriting the type
 * would mean dropping and recreating the column — which on a live table means
 * every user row rewritten, plus a window where the column does not exist.
 */
export class ExpenseReimbursement1786980000000 implements MigrationInterface {
  name = 'ExpenseReimbursement1786980000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    /* ── The new role ── */
    // IF NOT EXISTS so re-running against a database that already took this
    // migration (or a dev box where synchronize created it) is not an error.
    await queryRunner.query(
      `ALTER TYPE "users_role_enum" ADD VALUE IF NOT EXISTS 'finance'`,
    );

    /* ── Enums ── */
    await queryRunner.query(`
      DO $$ BEGIN
        CREATE TYPE "expense_claims_status_enum" AS ENUM
          ('submitted','info_requested','approved','paid','rejected','cancelled');
      EXCEPTION WHEN duplicate_object THEN NULL; END $$;
    `);
    await queryRunner.query(`
      DO $$ BEGIN
        CREATE TYPE "expense_claims_category_enum" AS ENUM
          ('travel','accommodation','meals','client_entertainment','equipment',
           'training','internet_phone','relocation','other');
      EXCEPTION WHEN duplicate_object THEN NULL; END $$;
    `);
    await queryRunner.query(`
      DO $$ BEGIN
        CREATE TYPE "expense_claims_payoutmethod_enum" AS ENUM ('bank_transfer','upi');
      EXCEPTION WHEN duplicate_object THEN NULL; END $$;
    `);
    await queryRunner.query(`
      DO $$ BEGIN
        CREATE TYPE "expense_claim_attachments_kind_enum" AS ENUM
          ('bill','bank_statement','other');
      EXCEPTION WHEN duplicate_object THEN NULL; END $$;
    `);
    await queryRunner.query(`
      DO $$ BEGIN
        CREATE TYPE "expense_claim_events_action_enum" AS ENUM
          ('raised','attachment_added','info_requested','resubmitted','approved',
           'rejected','paid','cancelled','payout_details_viewed');
      EXCEPTION WHEN duplicate_object THEN NULL; END $$;
    `);

    /* ── Claims ── */
    // Money is `bigint` paise, not `numeric`: the payslip fix established that
    // money in this codebase is computed in integer paise, and a decimal column
    // hands the driver a string that reintroduces float dust as soon as anything
    // sums it. Reimbursement totals are summed constantly.
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "expense_claims" (
        "id"                    uuid NOT NULL DEFAULT uuid_generate_v4(),
        "claimNo"               character varying NOT NULL,
        "raisedById"            character varying NOT NULL,
        "employeeId"            character varying,
        "raisedByName"          character varying,
        "projectId"             character varying NOT NULL,
        "projectName"           character varying,
        "category"              "expense_claims_category_enum" NOT NULL DEFAULT 'other',
        "title"                 character varying NOT NULL,
        "description"           text,
        "amountPaise"           bigint NOT NULL,
        "currency"              character varying NOT NULL DEFAULT 'INR',
        "expenseDate"           date NOT NULL,
        "payoutMethod"          "expense_claims_payoutmethod_enum" NOT NULL DEFAULT 'bank_transfer',
        "bankAccountHolder"     character varying,
        "bankName"              character varying,
        "bankAccountNumber"     character varying,
        "bankAccountLast4"      character varying,
        "bankIfsc"              character varying,
        "bankBranch"            character varying,
        "upiId"                 character varying,
        "status"                "expense_claims_status_enum" NOT NULL DEFAULT 'submitted',
        "decidedById"           character varying,
        "decidedByName"         character varying,
        "decidedAt"             TIMESTAMP,
        "decisionNote"          text,
        "approvedAmountPaise"   bigint,
        "paidAt"                TIMESTAMP,
        "paidById"              character varying,
        "paymentReference"      character varying,
        "createdAt"             TIMESTAMP NOT NULL DEFAULT now(),
        "updatedAt"             TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_expense_claims" PRIMARY KEY ("id")
      )
    `);
    // UNIQUE on the display code: two claims sharing EXP-1007 makes every
    // reference to one of them ambiguous, in mail and in conversation.
    await queryRunner.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS "IDX_expense_claims_claimNo" ON "expense_claims" ("claimNo")`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_expense_claims_raisedById" ON "expense_claims" ("raisedById")`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_expense_claims_employeeId" ON "expense_claims" ("employeeId")`,
    );
    // The finance inbox filters by project and status together, and the
    // unrouted-project scan groups by project — both are served by these.
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_expense_claims_projectId" ON "expense_claims" ("projectId")`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_expense_claims_status" ON "expense_claims" ("status")`,
    );

    /* ── Evidence ── */
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "expense_claim_attachments" (
        "id"            uuid NOT NULL DEFAULT uuid_generate_v4(),
        "claimId"       character varying NOT NULL,
        "kind"          "expense_claim_attachments_kind_enum" NOT NULL DEFAULT 'bill',
        "storagePath"   character varying NOT NULL,
        "filename"      character varying NOT NULL,
        "mimeType"      character varying,
        "sizeBytes"     integer NOT NULL DEFAULT 0,
        "uploadedById"  character varying,
        "createdAt"     TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_expense_claim_attachments" PRIMARY KEY ("id")
      )
    `);
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_expense_attachments_claimId" ON "expense_claim_attachments" ("claimId")`,
    );

    /* ── Project finance roster ── */
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "project_finance_members" (
        "id"            uuid NOT NULL DEFAULT uuid_generate_v4(),
        "projectId"     character varying NOT NULL,
        "projectName"   character varying,
        "userId"        character varying NOT NULL,
        "email"         character varying,
        "name"          character varying,
        "isPrimary"     boolean NOT NULL DEFAULT false,
        "addedById"     character varying,
        "addedByName"   character varying,
        "createdAt"     TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_project_finance_members" PRIMARY KEY ("id"),
        CONSTRAINT "UQ_project_finance_member" UNIQUE ("projectId", "userId")
      )
    `);
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_finance_members_projectId" ON "project_finance_members" ("projectId")`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_finance_members_userId" ON "project_finance_members" ("userId")`,
    );

    /* ── History ── */
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "expense_claim_events" (
        "id"          uuid NOT NULL DEFAULT uuid_generate_v4(),
        "claimId"     character varying NOT NULL,
        "action"      "expense_claim_events_action_enum" NOT NULL,
        "fromStatus"  "expense_claims_status_enum",
        "toStatus"    "expense_claims_status_enum",
        "actorId"     character varying,
        "actorName"   character varying,
        "actorRole"   character varying,
        "note"        text,
        "createdAt"   TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_expense_claim_events" PRIMARY KEY ("id")
      )
    `);
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_expense_events_claimId" ON "expense_claim_events" ("claimId")`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_expense_events_createdAt" ON "expense_claim_events" ("createdAt")`,
    );

    /* ── Notification types ── */
    await queryRunner.query(
      `ALTER TYPE "notifications_type_enum" ADD VALUE IF NOT EXISTS 'expense_claim'`,
    );
    await queryRunner.query(
      `ALTER TYPE "notifications_type_enum" ADD VALUE IF NOT EXISTS 'expense_paid'`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "expense_claim_events"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "project_finance_members"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "expense_claim_attachments"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "expense_claims"`);
    await queryRunner.query(`DROP TYPE IF EXISTS "expense_claim_events_action_enum"`);
    await queryRunner.query(`DROP TYPE IF EXISTS "expense_claim_attachments_kind_enum"`);
    await queryRunner.query(`DROP TYPE IF EXISTS "expense_claims_payoutmethod_enum"`);
    await queryRunner.query(`DROP TYPE IF EXISTS "expense_claims_category_enum"`);
    await queryRunner.query(`DROP TYPE IF EXISTS "expense_claims_status_enum"`);

    // The enum VALUES added to users_role_enum and notifications_type_enum are
    // deliberately left in place. Postgres cannot drop a value from an enum, so
    // the only way back is to rebuild the type and rewrite every dependent
    // column — on `users`, that is the table the whole app authenticates
    // against. An unused enum value is inert; a botched rewrite of `users.role`
    // is a total outage. Any finance user still present would also lose their
    // role, which is data loss well beyond the scope of a rollback.
  }
}
