import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Employee } from '../employees/entities/employee.entity';
import { User, UserRole } from '../users/entities/user.entity';
import { ProjectFinanceTeamService } from './project-finance-team.service';
import {
  ApprovalWorkflowStepConfig,
  ApproverType,
} from './entities/claim.enums';

export interface ResolvedApprover {
  approverId: string | null;
  isAdminEscalation: boolean;
}

/**
 * What the claim itself contributes to routing, beyond who raised it.
 *
 * Optional so every existing call site keeps working unchanged: a step that
 * does not care about the project resolves exactly as before.
 */
export interface RoutingContext {
  /** The project the claim is booked against, when it has one. */
  projectId?: string | null;
}

/**
 * Resolves who should act on one approval-workflow step, given the
 * claimant's employee record. Nothing like this exists elsewhere in the
 * codebase — every other module's "approver" is just "anyone holding role X"
 * (see LeavesService/RegularizationsService) — so self-approval prevention
 * and reporting-manager routing are new here, not a reuse of an existing
 * pattern.
 *
 * `Employee.managerId` is not used for any authorization logic anywhere else
 * in the codebase (confirmed by audit); it is treated here as another
 * Employee's id, which is the only interpretation consistent with the field
 * being called "manager".
 *
 * Resolution is a fixed 3-tier lookup (primary target -> role-pool fallback
 * -> Admin) so it can never loop.
 *
 * PROJECT_FINANCE_TEAM is the one approver type with a per-project
 * approver-of-record: `project_finance_members` records which finance analyst
 * carries which project's spend, so a claim reaches the analyst who owns that
 * project rather than whichever holder of the finance role happens to sort
 * first. It still falls through the same two tiers when a project has no
 * roster, so it cannot strand a claim.
 */
@Injectable()
export class ApprovalRoutingService {
  constructor(
    @InjectRepository(Employee)
    private readonly employeeRepo: Repository<Employee>,
    @InjectRepository(User)
    private readonly userRepo: Repository<User>,
    private readonly financeTeam: ProjectFinanceTeamService,
  ) {}

  async resolve(
    step: ApprovalWorkflowStepConfig,
    claimantEmployeeId: string,
    context: RoutingContext = {},
  ): Promise<ResolvedApprover> {
    const claimant = await this.employeeRepo.findOne({
      where: { id: claimantEmployeeId },
      relations: { user: true },
    });
    const claimantUserId = claimant?.user?.id;

    const primary = await this.primaryCandidate(step, claimant, context);
    if (primary && primary !== claimantUserId) {
      return { approverId: primary, isAdminEscalation: false };
    }

    const fallbackRole = this.fallbackRole(step);
    if (fallbackRole) {
      const fallback = await this.firstNonClaimantWithRole(
        fallbackRole,
        claimantUserId,
      );
      if (fallback) return { approverId: fallback, isAdminEscalation: false };
    }

    // No eligible non-claimant approver anywhere in the chain — Admin becomes
    // the ACTUAL approver (an assignment, not just a notification).
    const admin = await this.firstNonClaimantWithRole(
      UserRole.ADMIN,
      claimantUserId,
    );
    return { approverId: admin, isAdminEscalation: true };
  }

  private async primaryCandidate(
    step: ApprovalWorkflowStepConfig,
    claimant: Employee | null,
    context: RoutingContext,
  ): Promise<string | null> {
    switch (step.approverType) {
      case ApproverType.REPORTING_MANAGER:
        return this.resolveManagerUserId(claimant);
      case ApproverType.PROJECT_FINANCE_TEAM:
        // The project's own approver-of-record. Null when the project has no
        // roster (or none of it is active), which drops through to the FINANCE
        // role pool below rather than stranding the claim.
        return this.financeTeam.approverFor(
          context.projectId,
          claimant?.user?.id,
        );
      case ApproverType.DEPARTMENT_MANAGER:
      case ApproverType.PROJECT_MANAGER:
        // Not resolvable — this HRMS has no department-head or per-project
        // approver-of-record. Workflow configuration already rejects these
        // types (see ClaimApprovalWorkflowsService); this branch is defense
        // in depth against legacy/manually-inserted data, and deliberately
        // does NOT alias to REPORTING_MANAGER — that would misrepresent who
        // actually approved. Falls straight through to Admin escalation.
        return null;
      case ApproverType.SPECIFIC_USER:
        return step.specificUserId ?? null;
      case ApproverType.ADMIN:
        return null; // resolved via the Admin fallback below regardless
      case ApproverType.FINANCE: {
        // A plain FINANCE step prefers the project's owner when the claim has
        // one. Picking the first finance user by creation date is arbitrary the
        // moment there is more than one analyst, and it is arbitrary in a way
        // nobody notices until a claim is approved by someone who does not
        // carry that project's budget.
        const owner = await this.financeTeam.approverFor(
          context.projectId,
          claimant?.user?.id,
        );
        if (owner) return owner;
        return this.firstNonClaimantWithRole(step.role, claimant?.user?.id);
      }
      case ApproverType.HR:
      case ApproverType.PAYROLL:
      case ApproverType.ROLE_BASED:
        return this.firstNonClaimantWithRole(step.role, claimant?.user?.id);
      default:
        return null;
    }
  }

  private fallbackRole(step: ApprovalWorkflowStepConfig): UserRole | undefined {
    switch (step.approverType) {
      case ApproverType.REPORTING_MANAGER:
        return UserRole.MANAGER;
      case ApproverType.DEPARTMENT_MANAGER:
      case ApproverType.PROJECT_MANAGER:
        return undefined; // no safe fallback pool — straight to Admin escalation
      case ApproverType.PROJECT_FINANCE_TEAM:
        // An unrostered project is a configuration gap, not a reason to send a
        // reimbursement to Admin: any finance user can still act, and that is a
        // far better default than escalating every claim on a new project.
        return step.role ?? UserRole.FINANCE;
      default:
        return step.role;
    }
  }

  private async resolveManagerUserId(
    employee: Employee | null,
  ): Promise<string | null> {
    if (!employee?.managerId) return null;
    const manager = await this.employeeRepo.findOne({
      where: { id: employee.managerId },
      relations: { user: true },
    });
    return manager?.user?.id ?? null;
  }

  private async firstNonClaimantWithRole(
    role: UserRole | undefined,
    claimantUserId?: string,
  ): Promise<string | null> {
    if (!role) return null;
    const users = await this.userRepo.find({
      where: { role, isActive: true },
      order: { createdAt: 'ASC' },
    });
    return users.find((u) => u.id !== claimantUserId)?.id ?? null;
  }
}
