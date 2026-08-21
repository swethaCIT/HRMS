import {
  Controller,
  Get,
  Post,
  Body,
  Param,
  Patch,
  UseGuards,
} from '@nestjs/common';
import {
  ApiTags,
  ApiBearerAuth,
  ApiOperation,
  ApiForbiddenResponse,
} from '@nestjs/swagger';
import { RegularizationsService } from './regularizations.service';
import { CreateRegularizationDto } from './dto/create-regularization.dto';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { AccessControlService } from '../common/access/access-control.service';
import { User, UserRole } from '../users/entities/user.entity';

@ApiTags('regularizations')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('regularizations')
export class RegularizationsController {
  constructor(
    private readonly regularizationsService: RegularizationsService,
    private readonly access: AccessControlService,
  ) {}

  @Post()
  @ApiOperation({
    summary: 'Request an attendance correction',
    description: 'You may only file one in your own name.',
  })
  @ApiForbiddenResponse({
    description: 'You cannot file a correction for another employee',
  })
  async create(
    @Body() dto: CreateRegularizationDto,
    @CurrentUser() user: User,
  ) {
    await this.access.assertSelfOr(
      user,
      dto.employeeId,
      AccessControlService.ORG_WIDE,
      'attendance corrections',
    );
    return this.regularizationsService.create(dto);
  }

  @Get()
  @Roles(UserRole.MANAGER, UserRole.ADMIN)
  @ApiOperation({
    summary: 'Correction requests awaiting my decision (manager/Admin)',
    description:
      "A manager sees their direct reports' corrections; an admin sees " +
      'corrections filed by managers/HR/admins. HR does not approve these.',
  })
  async findAll(@CurrentUser() user: User) {
    const actorEmployeeId = await this.access.employeeIdOf(user);
    return this.regularizationsService.findAll(
      { id: user.id, role: user.role },
      actorEmployeeId,
    );
  }

  @Get('employee/:employeeId')
  @ApiOperation({
    summary: 'Corrections for one employee',
    description: 'Your own, or anyone’s if you approve them.',
  })
  async findByEmployee(
    @Param('employeeId') employeeId: string,
    @CurrentUser() user: User,
  ) {
    await this.access.assertSelfOr(
      user,
      employeeId,
      AccessControlService.ORG_WIDE_WITH_MANAGERS,
      'attendance corrections',
    );
    return this.regularizationsService.findByEmployee(employeeId);
  }

  /**
   * Approver identity comes from the token, not the body — see LeavesController.
   * Who may actually decide is dynamic: an employee's correction is decided by
   * their own manager; a manager's or HR's correction escalates to admin.
   */
  @Patch(':id/approve')
  @ApiForbiddenResponse({
    description:
      "Only this employee's manager (or admin, for a manager/HR applicant) may decide",
  })
  async approve(@Param('id') id: string, @CurrentUser() user: User) {
    const actorEmployeeId = await this.access.employeeIdOf(user);
    return this.regularizationsService.approve(
      id,
      { id: user.id, role: user.role },
      actorEmployeeId,
    );
  }

  @Patch(':id/reject')
  @ApiForbiddenResponse({
    description:
      "Only this employee's manager (or admin, for a manager/HR applicant) may decide",
  })
  async reject(
    @Param('id') id: string,
    @Body('reason') reason: string | undefined,
    @CurrentUser() user: User,
  ) {
    const actorEmployeeId = await this.access.employeeIdOf(user);
    return this.regularizationsService.reject(
      id,
      reason,
      { id: user.id, role: user.role },
      actorEmployeeId,
    );
  }
}
