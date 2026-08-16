import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Session storage for refresh tokens.
 *
 * Before this the app issued one 7-day access token and nothing else, so a
 * session could not be ended — a JWT is valid by signature alone, and there was
 * no server-side record to revoke.
 *
 * `tokenHash` is unique: it is the lookup key, and a duplicate would mean two
 * sessions sharing one secret. Tokens are stored hashed, never in the clear.
 */
export class RefreshTokens1786920000000 implements MigrationInterface {
  name = 'RefreshTokens1786920000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "refresh_tokens" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "userId" character varying NOT NULL,
        "tokenHash" character varying NOT NULL,
        "familyId" character varying NOT NULL,
        "expiresAt" TIMESTAMP NOT NULL,
        "revokedAt" TIMESTAMP,
        "revokedReason" character varying,
        "replacedByTokenId" uuid,
        "userAgent" character varying,
        "ip" character varying,
        "createdAt" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_refresh_tokens" PRIMARY KEY ("id")
      )
    `);
    await queryRunner.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS "UQ_refresh_tokens_hash" ON "refresh_tokens" ("tokenHash")`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_refresh_tokens_user" ON "refresh_tokens" ("userId")`,
    );
    // Revoking a whole family on reuse detection is a lookup by familyId.
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_refresh_tokens_family" ON "refresh_tokens" ("familyId")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_refresh_tokens_family"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_refresh_tokens_user"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "UQ_refresh_tokens_hash"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "refresh_tokens"`);
  }
}
