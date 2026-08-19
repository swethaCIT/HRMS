import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Renames `users.fcmToken` to `users.expoPushToken`.
 *
 * Push delivery moved from Firebase Cloud Messaging to Expo's push service.
 * The column is renamed rather than added-and-dropped so nothing is lost, but
 * the values themselves are now meaningless: an FCM registration token is not
 * an ExponentPushToken, and NotificationsService rejects anything that is not
 * one. They are cleared so no send is attempted against a dead token — every
 * client re-registers on next launch.
 */
export class ExpoPushToken1786940000000 implements MigrationInterface {
  name = 'ExpoPushToken1786940000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const hasOld = await queryRunner.hasColumn('users', 'fcmToken');
    const hasNew = await queryRunner.hasColumn('users', 'expoPushToken');
    if (hasOld && !hasNew) {
      await queryRunner.query(
        `ALTER TABLE "users" RENAME COLUMN "fcmToken" TO "expoPushToken"`,
      );
    } else if (!hasNew) {
      await queryRunner.query(
        `ALTER TABLE "users" ADD COLUMN "expoPushToken" character varying`,
      );
    }
    // FCM tokens cannot be used against the Expo API.
    await queryRunner.query(
      `UPDATE "users" SET "expoPushToken" = NULL WHERE "expoPushToken" IS NOT NULL`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    const hasNew = await queryRunner.hasColumn('users', 'expoPushToken');
    if (hasNew) {
      await queryRunner.query(
        `ALTER TABLE "users" RENAME COLUMN "expoPushToken" TO "fcmToken"`,
      );
      await queryRunner.query(
        `UPDATE "users" SET "fcmToken" = NULL WHERE "fcmToken" IS NOT NULL`,
      );
    }
  }
}
