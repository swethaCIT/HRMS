import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Consecutive failed sign-ins, and a time-boxed lock once they hit the cap.
 *
 * The password-reset OTP already burned its token after five wrong guesses.
 * The password itself had no equivalent — the only brake was the per-IP rate
 * limit, which an attacker spreads across addresses.
 */
export class LoginLockout1786930000000 implements MigrationInterface {
  name = 'LoginLockout1786930000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "failedLoginAttempts" integer NOT NULL DEFAULT 0`,
    );
    await queryRunner.query(
      `ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "lockedUntil" TIMESTAMP`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "users" DROP COLUMN IF EXISTS "lockedUntil"`,
    );
    await queryRunner.query(
      `ALTER TABLE "users" DROP COLUMN IF EXISTS "failedLoginAttempts"`,
    );
  }
}
