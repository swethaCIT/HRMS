import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Splits the candidate's name into first/last, and gives every onboarding
 * record a portal credential pair so the secure link is opened by signing in
 * rather than by possession of the URL alone.
 *
 * The login id is the existing `onboardingRef` — it is already UNIQUE and
 * indexed, already safe to show in email and UI, and reusing it avoids
 * inventing a second uniqueness constraint that could collide. Only the
 * password is secret, and it is stored bcrypt-hashed; the plaintext exists
 * exactly once, in the invite email.
 *
 * `portalFailedAttempts`/`portalLockedUntil` mirror the account lockout added
 * for login in 1786930000000-LoginLockout. The legacy `onboarding_invites`
 * flow has no such counter, which makes its public verify endpoint an
 * unlimited-guess oracle against a 6-digit code — not repeating that here.
 */
export class OnboardPortalCredentials1786950000000 implements MigrationInterface {
  name = 'OnboardPortalCredentials1786950000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // Every ADD is IF NOT EXISTS, and the two DROP NOT NULLs below exist, because
    // this migration has to run against two different starting schemas.
    //
    // A never-committed migration named OnboardNotifyLoginAuth1786946952215 was
    // applied to the shared database. It implemented the same feature a different
    // way: a separate `loginId` column plus `mustChangePassword`/`lastLoginAt`,
    // with `loginId` and `passwordHash` both NOT NULL. Its source exists on no
    // branch, so it cannot be reverted — only reconciled forward.
    //
    // Left alone, that schema breaks the committed design outright: HR could not
    // create an onboarding record at all, because `loginId` is NOT NULL with no
    // default and nothing in this codebase writes it, and `passwordHash` is NOT
    // NULL while OnboardingCredentialsService deliberately issues the password
    // AFTER the row is saved. Both inserts would fail with a not-null violation.
    await queryRunner.query(
      `ALTER TABLE "onboarding_records" ADD COLUMN IF NOT EXISTS "firstName" character varying`,
    );
    await queryRunner.query(
      `ALTER TABLE "onboarding_records" ADD COLUMN IF NOT EXISTS "lastName" character varying`,
    );
    await queryRunner.query(
      `ALTER TABLE "onboarding_records" ADD COLUMN IF NOT EXISTS "passwordHash" character varying`,
    );
    await queryRunner.query(
      `ALTER TABLE "onboarding_records" ADD COLUMN IF NOT EXISTS "credentialsIssuedAt" TIMESTAMP`,
    );
    await queryRunner.query(
      `ALTER TABLE "onboarding_records" ADD COLUMN IF NOT EXISTS "portalFailedAttempts" integer NOT NULL DEFAULT 0`,
    );
    await queryRunner.query(
      `ALTER TABLE "onboarding_records" ADD COLUMN IF NOT EXISTS "portalLockedUntil" TIMESTAMP`,
    );

    // The password is issued after the insert, so this column can never be NOT
    // NULL. No-op on a database that never saw the ghost migration.
    await queryRunner.query(
      `ALTER TABLE "onboarding_records" ALTER COLUMN "passwordHash" DROP NOT NULL`,
    );

    // `loginId` is a vestige of the abandoned design: the committed one uses
    // `onboardingRef` as the login id (already UNIQUE and safe to display), so
    // nothing writes `loginId`. It is relaxed rather than dropped — the rows that
    // have it are real candidates, and a DROP COLUMN cannot be undone. Existing
    // values already equal `onboardingRef`, so keeping them costs nothing.
    await queryRunner.query(`
            DO $$
            BEGIN
              IF EXISTS (
                SELECT 1 FROM information_schema.columns
                WHERE table_name = 'onboarding_records' AND column_name = 'loginId'
              ) THEN
                ALTER TABLE "onboarding_records" ALTER COLUMN "loginId" DROP NOT NULL;
              END IF;
            END $$
        `);

    // Backfill existing rows: split tempName on the FIRST space, so
    // "Priya Raghavan Iyer" becomes first="Priya", last="Raghavan Iyer"
    // rather than dropping the middle portion.
    await queryRunner.query(`
            UPDATE "onboarding_records"
            SET "firstName" = split_part("tempName", ' ', 1),
                "lastName"  = NULLIF(substr("tempName", strpos("tempName", ' ') + 1), "tempName")
            WHERE "firstName" IS NULL
              AND "tempName" IS NOT NULL
        `);

    // Rewrite the two invite templates: they now carry the company blurb and
    // the credential pair alongside the link. Still plain text — MailService
    // has no HTML path — and still no form data.
    await queryRunner.query(`
            UPDATE "notification_templates"
            SET "subject" = 'Welcome to {{company}} — Your Onboarding Login',
                "body" = E'Hi {{name}},\\n\\n{{about}}\\n\\nWe are delighted to have you joining us. To complete your onboarding, please sign in to the candidate portal and fill in your details.\\n\\nOnboarding Portal: {{link}}\\n\\nLogin ID: {{loginId}}\\nPassword: {{password}}\\n\\nThese credentials are personal to you — please do not share them. The portal closes {{expiryDays}} days from today, so please complete your details before then.\\n\\nOnce you submit, our HR team will review your information and get back to you.\\n\\nLooking forward to welcoming you to the team!\\n\\n{{company}} HR'
            WHERE "key" = 'onboarding.invite.fresher'
        `);

    await queryRunner.query(`
            UPDATE "notification_templates"
            SET "subject" = '{{company}} — Your Onboarding Login',
                "body" = E'Hi {{name}},\\n\\n{{about}}\\n\\nWelcome aboard. To complete your onboarding, please sign in to the candidate portal and fill in your details.\\n\\nOnboarding Portal: {{link}}\\n\\nLogin ID: {{loginId}}\\nPassword: {{password}}\\n\\nAs an experienced hire you will also be asked to upload a few employment documents, so please have these ready:\\n  - Experience certificate\\n  - Relieving letter from your previous employer\\n  - Your last 3 payslips\\n  - Proof of employment\\n\\nThese credentials are personal to you — please do not share them. The portal closes {{expiryDays}} days from today.\\n\\nOnce you submit, our HR team will review your information and get back to you.\\n\\n{{company}} HR'
            WHERE "key" = 'onboarding.invite.experienced'
        `);

    // The change-request mail must point at the portal too, and remind them
    // the original credentials still work — no new password is ever issued
    // for a correction cycle.
    await queryRunner.query(`
            UPDATE "notification_templates"
            SET "body" = E'Hi {{name}},\\n\\nHR has reviewed your onboarding submission and asked for a few changes:\\n\\n{{comments}}\\n\\nPlease sign in to the candidate portal with the same Login ID and password from your original welcome email and update your details:\\n\\n{{link}}\\n\\nLogin ID: {{loginId}}\\n\\n{{company}} HR'
            WHERE "key" = 'onboarding.changes_requested'
        `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "onboarding_records" DROP COLUMN "portalLockedUntil"`,
    );
    await queryRunner.query(
      `ALTER TABLE "onboarding_records" DROP COLUMN "portalFailedAttempts"`,
    );
    await queryRunner.query(
      `ALTER TABLE "onboarding_records" DROP COLUMN "credentialsIssuedAt"`,
    );
    await queryRunner.query(
      `ALTER TABLE "onboarding_records" DROP COLUMN "passwordHash"`,
    );
    await queryRunner.query(
      `ALTER TABLE "onboarding_records" DROP COLUMN "lastName"`,
    );
    await queryRunner.query(
      `ALTER TABLE "onboarding_records" DROP COLUMN "firstName"`,
    );
    // Templates are left as-is: reverting their text would be lossy if HR has
    // since edited them, and the new placeholders are harmless when unused.
  }
}
