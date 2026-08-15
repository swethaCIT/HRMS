import { Module } from '@nestjs/common';
import { JobsController } from './jobs.controller';
import { TeamCalendarModule } from '../team-calendar/team-calendar.module';
import { NotificationsModule } from '../notifications/notifications.module';

/**
 * Lets an external scheduler drive the same work the in-process crons do —
 * required on hosts that suspend an idle service (see JobsController).
 */
@Module({
  imports: [TeamCalendarModule, NotificationsModule],
  controllers: [JobsController],
})
export class JobsModule {}
