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
import { Employee } from '../employees/entities/employee.entity';
import { User } from '../users/entities/user.entity';
import { ClaimsService } from './claims.service';
import { ClaimCategoriesService } from './claim-categories.service';
import { ClaimPoliciesService } from './claim-policies.service';
import { ClaimApprovalWorkflowsService } from './claim-approval-workflows.service';
import { PolicyResolutionService } from './policy-resolution.service';
import { BenefitBalanceService } from './benefit-balance.service';
import { ApprovalRoutingService } from './approval-routing.service';
import { ClaimsController } from './claims.controller';
import { ClaimCategoriesController } from './claim-categories.controller';
import { ClaimPoliciesController } from './claim-policies.controller';
import { ClaimApprovalWorkflowsController } from './claim-approval-workflows.controller';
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
      Employee,
      User,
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
  ],
  providers: [
    ClaimsService,
    ClaimCategoriesService,
    ClaimPoliciesService,
    ClaimApprovalWorkflowsService,
    PolicyResolutionService,
    BenefitBalanceService,
    ApprovalRoutingService,
  ],
  exports: [ClaimsService],
})
export class ClaimsModule {}
