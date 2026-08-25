import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Drops the expense-reimbursement tables, superseded by the Claims module.
 *
 * Both modules landed within a day of each other and did the same job. Claims
 * is the one that survived — versioned policies, locked benefit balances,
 * configurable approval workflows and settlements — with the expense module's
 * per-project finance routing ported onto it (1787660000000).
 *
 * Note the table this does NOT drop: `project_finance_members`. The expense
 * module created it, and the Claims port now owns it — same name, same shape,
 * and 1787660000000 creates it with IF NOT EXISTS precisely so either order
 * works. Dropping it here would delete the live routing table.
 *
 * Deliberately NOT reversible in full — see `down`.
 */
export class RetireExpenseModule1787670000000 implements MigrationInterface {
  name = 'RetireExpenseModule1787670000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // Child tables first: nothing references these, but dropping evidence and
    // history before the claim they belong to keeps the order sane if foreign
    // keys are ever added to a restored copy.
    await queryRunner.query(`DROP TABLE IF EXISTS "expense_claim_attachments"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "expense_claim_events"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "expense_claims"`);

    await queryRunner.query(
      `DROP TYPE IF EXISTS "expense_claim_events_action_enum"`,
    );
    await queryRunner.query(
      `DROP TYPE IF EXISTS "expense_claim_attachments_kind_enum"`,
    );
    await queryRunner.query(
      `DROP TYPE IF EXISTS "expense_claims_payoutmethod_enum"`,
    );
    await queryRunner.query(
      `DROP TYPE IF EXISTS "expense_claims_category_enum"`,
    );
    await queryRunner.query(`DROP TYPE IF EXISTS "expense_claims_status_enum"`);

    // The 'expense_claim' and 'expense_paid' values stay on
    // notifications_type_enum: Postgres cannot drop a single enum value, and
    // rows already delivered to someone's inbox still carry them. The mobile
    // notification filter maps them alongside 'claim' for that reason.
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // Intentionally a no-op.
    //
    // Recreating empty tables would be a lie: it restores the schema but not
    // the claims, receipts or audit history that lived in it, and code that
    // reads them no longer exists. If these rows matter, they need restoring
    // from a backup taken before this migration ran — which is a deliberate
    // operational decision, not something a rollback should fake.
    //
    // `queryRunner` is referenced so the signature stays honest about being a
    // migration rather than looking like an oversight.
    void queryRunner;
  }
}
