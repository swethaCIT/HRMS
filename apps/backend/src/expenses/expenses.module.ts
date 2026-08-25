import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ExpensesService } from './expenses.service';
import { ExpensesController } from './expenses.controller';
import { FinanceTeamService } from './finance-team.service';
import { FinanceTeamController } from './finance-team.controller';
import { ExpenseClaim } from './entities/expense-claim.entity';
import { ExpenseClaimAttachment } from './entities/expense-attachment.entity';
import { ExpenseClaimEvent } from './entities/expense-claim-event.entity';
import { ProjectFinanceMember } from './entities/project-finance-member.entity';
import { Project } from '../projects/entities/project.entity';
import { Employee } from '../employees/entities/employee.entity';
import { User } from '../users/entities/user.entity';
import { StorageModule } from '../storage/storage.module';
import { MailModule } from '../mail/mail.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { UsersModule } from '../users/users.module';

/**
 * Expense reimbursement: claims, their evidence, the project finance roster
 * that routes them, and the append-only history.
 *
 * Project/Employee/User repositories are registered here rather than reaching
 * through ProjectsModule or EmployeesModule, because all this module needs from
 * them is a name, an email and a role — pulling in their services would import
 * their whole surface (and their circular dependencies) for three lookups.
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([
      ExpenseClaim,
      ExpenseClaimAttachment,
      ExpenseClaimEvent,
      ProjectFinanceMember,
      Project,
      Employee,
      User,
    ]),
    StorageModule,
    MailModule,
    NotificationsModule,
    UsersModule,
  ],
  controllers: [ExpensesController, FinanceTeamController],
  providers: [ExpensesService, FinanceTeamService],
  exports: [ExpensesService, FinanceTeamService],
})
export class ExpensesModule {}
