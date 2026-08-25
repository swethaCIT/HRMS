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
import { FinanceTeamService } from './finance-team.service';
import { AddFinanceMemberDto } from './dto/decide-expense-claim.dto';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { User, UserRole } from '../users/entities/user.entity';

/**
 * Which finance users own which project's claims.
 *
 * Admin-only for writes throughout: a finance user able to add themselves to a
 * project could grant themselves that project's payout details, which defeats
 * the point of scoping claims to a project team in the first place.
 */
@ApiTags('expense-finance-team')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('expense-finance-team')
export class FinanceTeamController {
  constructor(private readonly financeTeam: FinanceTeamService) {}

  @Get('users')
  @Roles(UserRole.ADMIN)
  @ApiOperation({ summary: 'Every active finance user, for the assignment picker (admin)' })
  users() {
    return this.financeTeam.financeUsers();
  }

  /** Readable by finance too — they need to know who else covers a project. */
  @Get('project/:projectId')
  @Roles(UserRole.ADMIN, UserRole.FINANCE)
  @ApiOperation({ summary: 'The finance roster for one project (admin/finance)' })
  @ApiParam({ name: 'projectId' })
  list(@Param('projectId') projectId: string) {
    return this.financeTeam.list(projectId);
  }

  @Get('mine')
  @Roles(UserRole.FINANCE)
  @ApiOperation({ summary: 'Project ids whose claims I review (finance)' })
  mine(@CurrentUser() user: User) {
    return this.financeTeam.projectIdsFor(user.id);
  }

  @Post('project/:projectId')
  @Roles(UserRole.ADMIN)
  @ApiOperation({ summary: 'Assign a finance user to a project (admin)' })
  @ApiParam({ name: 'projectId' })
  add(
    @Param('projectId') projectId: string,
    @Body() dto: AddFinanceMemberDto,
    @CurrentUser() user: User,
  ) {
    return this.financeTeam.add(projectId, dto, {
      id: user.id,
      email: user.email,
    });
  }

  @Delete('project/:projectId/user/:userId')
  @Roles(UserRole.ADMIN)
  @ApiOperation({ summary: 'Remove a finance user from a project (admin)' })
  @ApiParam({ name: 'projectId' })
  @ApiParam({ name: 'userId' })
  remove(
    @Param('projectId') projectId: string,
    @Param('userId') userId: string,
  ) {
    return this.financeTeam.remove(projectId, userId);
  }
}
