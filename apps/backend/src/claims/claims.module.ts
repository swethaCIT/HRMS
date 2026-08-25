import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Claim } from './entities/claim.entity';
import { ClaimCategory } from './entities/claim-category.entity';
import { ClaimPolicy } from './entities/claim-policy.entity';
import { ClaimApprovalWorkflow } from './entities/claim-approval-workflow.entity';
import { BenefitBalance } from './entities/benefit-balance.entity';
import { ClaimReceipt } from './entities/claim-receipt.entity';
import { ClaimApproval } from './entities/claim-approval.entity';
import { Settlement } from './entities/settlement.entity';
import { ProjectFinanceMember } from './entities/project-finance-member.entity';
import { Employee } from '../employees/entities/employee.entity';
import { Project } from '../projects/entities/project.entity';
import { User } from '../users/entities/user.entity';
import { ClaimsService } from './claims.service';
import { ClaimCategoriesService } from './claim-categories.service';
import { ClaimPoliciesService } from './claim-policies.service';
import { ClaimApprovalWorkflowsService } from './claim-approval-workflows.service';
import { PolicyResolutionService } from './policy-resolution.service';
import { BenefitBalanceService } from './benefit-balance.service';
import { ApprovalRoutingService } from './approval-routing.service';
import { ProjectFinanceTeamService } from './project-finance-team.service';
import { ClaimsController } from './claims.controller';
import { ClaimCategoriesController } from './claim-categories.controller';
import { ClaimPoliciesController } from './claim-policies.controller';
import { ClaimApprovalWorkflowsController } from './claim-approval-workflows.controller';
import { ProjectFinanceTeamController } from './project-finance-team.controller';
import { NotificationsModule } from '../notifications/notifications.module';
import { MailModule } from '../mail/mail.module';
import { StorageModule } from '../storage/storage.module';
import { AuditModule } from '../audit/audit.module';
import { AccessControlModule } from '../common/access/access-control.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      Claim,
      ClaimCategory,
      ClaimPolicy,
      ClaimApprovalWorkflow,
      BenefitBalance,
      ClaimReceipt,
      ClaimApproval,
      Settlement,
      ProjectFinanceMember,
      Employee,
      User,
      // Only a name is needed off a Project (to label the roster), so the
      // repository is registered here rather than importing ProjectsModule and
      // pulling its whole surface in for one lookup.
      Project,
    ]),
    NotificationsModule,
    MailModule,
    StorageModule,
    AuditModule,
    AccessControlModule,
  ],
  controllers: [
    ClaimsController,
    ClaimCategoriesController,
    ClaimPoliciesController,
    ClaimApprovalWorkflowsController,
    ProjectFinanceTeamController,
  ],
  providers: [
    ClaimsService,
    ClaimCategoriesService,
    ClaimPoliciesService,
    ClaimApprovalWorkflowsService,
    PolicyResolutionService,
    BenefitBalanceService,
    ApprovalRoutingService,
    ProjectFinanceTeamService,
  ],
  exports: [ClaimsService, ProjectFinanceTeamService],
})
export class ClaimsModule {}
