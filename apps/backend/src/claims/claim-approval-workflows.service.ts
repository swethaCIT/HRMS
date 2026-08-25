import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { ClaimApprovalWorkflow } from './entities/claim-approval-workflow.entity';
import { CreateApprovalWorkflowDto } from './dto/create-approval-workflow.dto';
import { ApproverType } from './entities/claim.enums';

/**
 * DEPARTMENT_MANAGER and PROJECT_MANAGER exist as ApproverType values (the
 * spec lists them as supported approver types) but this HRMS has no
 * department-head-of-record or per-project-manager-of-record concept to
 * resolve them against — Employee only has a single `managerId` (reporting
 * manager). Rather than silently routing them to the reporting manager
 * (which previously happened and would misrepresent who actually approved),
 * workflow configuration explicitly rejects them until real resolution
 * exists.
 *
 * PROJECT_FINANCE_TEAM is deliberately NOT in that set: it does have a
 * resolvable approver-of-record (`project_finance_members`), which is exactly
 * the "real resolution" this comment was waiting for.
 */
const UNSUPPORTED_APPROVER_TYPES = new Set([
  ApproverType.DEPARTMENT_MANAGER,
  ApproverType.PROJECT_MANAGER,
]);

@Injectable()
export class ClaimApprovalWorkflowsService {
  constructor(
    @InjectRepository(ClaimApprovalWorkflow)
    private readonly workflowRepo: Repository<ClaimApprovalWorkflow>,
  ) {}

  findAll(): Promise<ClaimApprovalWorkflow[]> {
    return this.workflowRepo.find({
      where: { active: true },
      order: { name: 'ASC' },
    });
  }

  async findOne(id: string): Promise<ClaimApprovalWorkflow> {
    const workflow = await this.workflowRepo.findOne({ where: { id } });
    if (!workflow) throw new NotFoundException('Approval workflow not found');
    return workflow;
  }

  private assertSupportedApproverTypes(dto: CreateApprovalWorkflowDto): void {
    const unsupported = dto.steps.filter((s) =>
      UNSUPPORTED_APPROVER_TYPES.has(s.approverType),
    );
    if (unsupported.length) {
      throw new BadRequestException(
        `Approver type(s) ${[...new Set(unsupported.map((s) => s.approverType))].join(', ')} are not yet supported ` +
          '— this HRMS has no department-head or per-project-manager resolution. Use REPORTING_MANAGER, ' +
          'a specific role (HR/FINANCE/PAYROLL/ROLE_BASED), SPECIFIC_USER, or ADMIN instead.',
      );
    }
  }

  async create(dto: CreateApprovalWorkflowDto): Promise<ClaimApprovalWorkflow> {
    this.assertSupportedApproverTypes(dto);
    const steps = [...dto.steps].sort((a, b) => a.order - b.order);
    return this.workflowRepo.save(this.workflowRepo.create({ ...dto, steps }));
  }
}
