import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Per-project finance ownership for claims.
 *
 * Adds `project_finance_members` — the "per-project approver-of-record" that
 * ApprovalRoutingService and ClaimApprovalWorkflowsService both documented as
 * missing — and `claims.projectId`, which those steps route on.
 *
 * Runs after the Claims migration (1787654116255), since it extends its table.
 *
 * The `PROJECT_FINANCE_TEAM` value is added to the existing approver-type enum
 * in place. Postgres allows adding a value to an enum without a rewrite;
 * recreating the type would mean dropping and recreating every dependent
 * column, and `claim_approvals.approverType` is a live audit record.
 */
export class ClaimProjectFinanceTeam1787660000000 implements MigrationInterface {
  name = 'ClaimProjectFinanceTeam1787660000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    /* ── The roster ── */
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "project_finance_members" (
        "id"          uuid NOT NULL DEFAULT uuid_generate_v4(),
        "projectId"   character varying NOT NULL,
        "projectName" character varying,
        "userId"      character varying NOT NULL,
        "email"       character varying,
        "name"        character varying,
        "isPrimary"   boolean NOT NULL DEFAULT false,
        "addedById"   character varying,
        "addedByName" character varying,
        "createdAt"   TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_project_finance_members" PRIMARY KEY ("id"),
        CONSTRAINT "UQ_project_finance_member" UNIQUE ("projectId", "userId")
      )
    `);
    // Routing reads by project on every approval step; the admin roster screen
    // and a finance user's own scope read by user.
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_finance_members_projectId" ON "project_finance_members" ("projectId")`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_finance_members_userId" ON "project_finance_members" ("userId")`,
    );

    /* ── The routing key on the claim ── */
    // Nullable with no backfill: a benefit or compensation claim belongs to a
    // person, not a project, and existing rows kept their project (if any) as a
    // free-form key inside `fields`. Guessing which jsonb key meant "project"
    // and promoting it would be inventing routing data for already-decided
    // claims — those keep routing by role exactly as they did.
    await queryRunner.query(
      `ALTER TABLE "claims" ADD COLUMN IF NOT EXISTS "projectId" character varying`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_claims_projectId" ON "claims" ("projectId")`,
    );

    /* ── The new approver type ── */
    await queryRunner.query(
      `ALTER TYPE "public"."claim_approvals_approvertype_enum" ADD VALUE IF NOT EXISTS 'PROJECT_FINANCE_TEAM'`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_claims_projectId"`);
    await queryRunner.query(
      `ALTER TABLE "claims" DROP COLUMN IF EXISTS "projectId"`,
    );
    await queryRunner.query(`DROP TABLE IF EXISTS "project_finance_members"`);

    // 'PROJECT_FINANCE_TEAM' is left on the enum: Postgres cannot drop a single
    // enum value, and rebuilding the type would rewrite
    // `claim_approvals.approverType` — a live audit column. The same trade-off
    // the Claims migration makes for 'finance' and 'claim'. An unused enum
    // value is inert; a botched rewrite of an audit table is not.
  }
}
