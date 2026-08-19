import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Stores the path of the generated onboarding submission PDF on the form
 * response row.
 *
 * Nullable with no backfill on purpose: submissions that predate this column
 * have no sheet, and generating one for every historical row inside a
 * migration would mean a Supabase Storage round-trip per record with no way to
 * roll back the uploaded objects. Those rows simply report no PDF until the
 * candidate resubmits; HR still has the full detail on the review screen.
 */
export class OnboardSubmissionPdf1786960000000 implements MigrationInterface {
  name = 'OnboardSubmissionPdf1786960000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "onboarding_form_responses" ADD COLUMN IF NOT EXISTS "submissionPdfPath" character varying`,
    );

    // Widen notifications.body from the default varchar(255) to text. The
    // onboarding submission summary HR receives is far longer than that, and so
    // is a forward carrying several address fields — Postgres rejects an
    // oversized value rather than truncating it, so the notification simply
    // failed to insert. USING is unnecessary: varchar to text is a no-rewrite
    // cast, so this is a metadata-only change even on a large table.
    await queryRunner.query(
      `ALTER TABLE "notifications" ALTER COLUMN "body" TYPE text`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // Truncate before narrowing: any body longer than 255 characters would make
    // the type change fail, and failing to roll back is worse than losing the
    // tail of a notification that has already been delivered.
    await queryRunner.query(
      `UPDATE "notifications" SET "body" = left("body", 255) WHERE length("body") > 255`,
    );
    await queryRunner.query(
      `ALTER TABLE "notifications" ALTER COLUMN "body" TYPE character varying(255)`,
    );
    await queryRunner.query(
      `ALTER TABLE "onboarding_form_responses" DROP COLUMN "submissionPdfPath"`,
    );
  }
}
