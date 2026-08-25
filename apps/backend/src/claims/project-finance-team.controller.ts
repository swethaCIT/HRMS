import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import { ProjectFinanceTeamService } from './project-finance-team.service';
import { AssignFinanceMemberDto } from './dto/assign-finance-member.dto';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { User, UserRole } from '../users/entities/user.entity';

/**
 * Which finance users own which project's claims — the roster
 * PROJECT_FINANCE_TEAM approval steps resolve against.
 *
 * Every write is admin-only. A finance user able to add themselves to a project
 * would become that project's approver-of-record on their own authority, which
 * is precisely what scoping claims to a project is meant to prevent.
 */
@ApiTags('claim-finance-teams')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('claim-finance-teams')
export class ProjectFinanceTeamController {
  constructor(private readonly financeTeam: ProjectFinanceTeamService) {}

  @Get('users')
  @Roles(UserRole.ADMIN)
  @ApiOperation({ summary: 'Active finance users, for the assignment picker (Admin)' })
  users() {
    return this.financeTeam.financeUsers();
  }

  /** Finance can read a roster too — they need to know who else covers a project. */
  @Get('project/:projectId')
  @Roles(UserRole.ADMIN, UserRole.FINANCE)
  @ApiOperation({ summary: 'The finance roster for one project (Admin/Finance)' })
  @ApiParam({ name: 'projectId' })
  list(@Param('projectId') projectId: string) {
    return this.financeTeam.list(projectId);
  }

  @Get('mine')
  @Roles(UserRole.FINANCE)
  @ApiOperation({ summary: 'Project ids whose claims I own (Finance)' })
  mine(@CurrentUser() user: User) {
    return this.financeTeam.projectIdsFor(user.id);
  }

  @Post('project/:projectId')
  @Roles(UserRole.ADMIN)
  @ApiOperation({ summary: 'Assign a finance user to a project (Admin)' })
  @ApiParam({ name: 'projectId' })
  add(
    @Param('projectId') projectId: string,
    @Body() dto: AssignFinanceMemberDto,
    @CurrentUser() user: User,
  ) {
    return this.financeTeam.add(projectId, dto, {
      id: user.id,
      email: user.email,
    });
  }

  @Delete('project/:projectId/user/:userId')
  @Roles(UserRole.ADMIN)
  @ApiOperation({ summary: 'Remove a finance user from a project (Admin)' })
  @ApiParam({ name: 'projectId' })
  @ApiParam({ name: 'userId' })
  remove(
    @Param('projectId') projectId: string,
    @Param('userId') userId: string,
  ) {
    return this.financeTeam.remove(projectId, userId);
  }
}
