import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Employee } from '../employees/entities/employee.entity';
import { User, UserRole } from '../users/entities/user.entity';
import {
  ApprovalWorkflowStepConfig,
  ApproverType,
} from './entities/claim.enums';

export interface ResolvedApprover {
  approverId: string | null;
  isAdminEscalation: boolean;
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
 */
@Injectable()
export class ApprovalRoutingService {
  constructor(
    @InjectRepository(Employee)
    private readonly employeeRepo: Repository<Employee>,
    @InjectRepository(User)
    private readonly userRepo: Repository<User>,
  ) {}

  async resolve(
    step: ApprovalWorkflowStepConfig,
    claimantEmployeeId: string,
  ): Promise<ResolvedApprover> {
    const claimant = await this.employeeRepo.findOne({
      where: { id: claimantEmployeeId },
      relations: { user: true },
    });
    const claimantUserId = claimant?.user?.id;

    const primary = await this.primaryCandidate(step, claimant);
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
  ): Promise<string | null> {
    switch (step.approverType) {
      case ApproverType.REPORTING_MANAGER:
        return this.resolveManagerUserId(claimant);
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
      case ApproverType.HR:
      case ApproverType.FINANCE:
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
