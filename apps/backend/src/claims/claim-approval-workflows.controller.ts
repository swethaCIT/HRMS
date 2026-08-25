import { Body, Controller, Get, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { ClaimApprovalWorkflowsService } from './claim-approval-workflows.service';
import { CreateApprovalWorkflowDto } from './dto/create-approval-workflow.dto';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { UserRole } from '../users/entities/user.entity';

@ApiTags('claim-approval-workflows')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.ADMIN)
@Controller('claim-approval-workflows')
export class ClaimApprovalWorkflowsController {
  constructor(
    private readonly workflowsService: ClaimApprovalWorkflowsService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'List configured approval workflows' })
  findAll() {
    return this.workflowsService.findAll();
  }

  @Post()
  @ApiOperation({
    summary:
      'Create an approval workflow (an ordered set of steps a policy can reference)',
  })
  create(@Body() dto: CreateApprovalWorkflowDto) {
    return this.workflowsService.create(dto);
  }
}
