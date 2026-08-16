import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Adds the two ticket fields the mobile form has always collected but never
 * sent: `workMode` and `notifyTo`. Both nullable — every existing ticket
 * predates them, and neither is required to raise a ticket.
 */
export class TicketWorkModeNotifyTo1786890000000 implements MigrationInterface {
  name = 'TicketWorkModeNotifyTo1786890000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "tickets" ADD COLUMN IF NOT EXISTS "workMode" character varying`,
    );
    await queryRunner.query(
      `ALTER TABLE "tickets" ADD COLUMN IF NOT EXISTS "notifyTo" text`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "tickets" DROP COLUMN IF EXISTS "notifyTo"`,
    );
    await queryRunner.query(
      `ALTER TABLE "tickets" DROP COLUMN IF EXISTS "workMode"`,
    );
  }
}
