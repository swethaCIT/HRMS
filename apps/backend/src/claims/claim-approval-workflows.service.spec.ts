import { BadRequestException } from '@nestjs/common';
import { ClaimApprovalWorkflowsService } from './claim-approval-workflows.service';
import { ApproverType, ClaimStatus } from './entities/claim.enums';
import { UserRole } from '../users/entities/user.entity';

function stubRepo() {
  return {
    save: jest.fn(async (e: any) => e),
    create: jest.fn((d: any) => d),
    find: jest.fn(),
    findOne: jest.fn(),
  };
}

describe('ClaimApprovalWorkflowsService — unsupported approver types', () => {
  it.each([ApproverType.DEPARTMENT_MANAGER, ApproverType.PROJECT_MANAGER])(
    'rejects a workflow step configured with %s',
    async (approverType) => {
      const repo = stubRepo();
      const service = new ClaimApprovalWorkflowsService(repo as any);

      await expect(
        service.create({
          name: 'Bad workflow',
          steps: [
            {
              order: 1,
              approverType,
              reviewStatus: ClaimStatus.MANAGER_REVIEW,
            },
          ],
        } as any),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(repo.save).not.toHaveBeenCalled();
    },
  );

  it('accepts a workflow using only supported approver types', async () => {
    const repo = stubRepo();
    const service = new ClaimApprovalWorkflowsService(repo as any);

    await service.create({
      name: 'Manager -> Finance',
      steps: [
        {
          order: 1,
          approverType: ApproverType.REPORTING_MANAGER,
          reviewStatus: ClaimStatus.MANAGER_REVIEW,
        },
        {
          order: 2,
          approverType: ApproverType.FINANCE,
          role: UserRole.FINANCE,
          reviewStatus: ClaimStatus.FINANCE_REVIEW,
        },
      ],
    });
    expect(repo.save).toHaveBeenCalled();
  });
});
