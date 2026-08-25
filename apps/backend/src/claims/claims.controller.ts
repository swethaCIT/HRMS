import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import { ClaimsService } from './claims.service';
import { CreateClaimDto } from './dto/create-claim.dto';
import { UpdateClaimDraftDto } from './dto/update-claim-draft.dto';
import { ReviseClaimDto } from './dto/revise-claim.dto';
import { DecideClaimDto } from './dto/decide-claim.dto';
import { CancelClaimDto } from './dto/cancel-claim.dto';
import { ProcessSettlementDto } from './dto/process-settlement.dto';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { SkipAudit } from '../audit/skip-audit.decorator';
import { AccessControlService } from '../common/access/access-control.service';
import { User, UserRole } from '../users/entities/user.entity';
import { ClaimStatus, FinancialTreatment } from './entities/claim.enums';

@ApiTags('claims')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('claims')
export class ClaimsController {
  constructor(
    private readonly claimsService: ClaimsService,
    private readonly access: AccessControlService,
  ) {}

  private async selfEmployeeId(user: User): Promise<string> {
    const employeeId = await this.access.employeeIdOf(user);
    if (!employeeId)
      throw new BadRequestException(
        'No employee record is linked to your account.',
      );
    return employeeId;
  }

  // ── Employee: create / edit / submit ──────────────────────────────────

  @Post()
  @ApiOperation({
    summary: 'Create a claim (draft, or submit immediately with submit:true)',
  })
  async create(@Body() dto: CreateClaimDto, @CurrentUser() user: User) {
    const employeeId = await this.selfEmployeeId(user);
    return this.claimsService.create(dto, employeeId);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Edit a draft claim' })
  @ApiParam({ name: 'id' })
  async updateDraft(
    @Param('id') id: string,
    @Body() dto: UpdateClaimDraftDto,
    @CurrentUser() user: User,
  ) {
    const employeeId = await this.selfEmployeeId(user);
    return this.claimsService.updateDraft(id, dto, employeeId);
  }

  @Post(':id/submit')
  @ApiOperation({ summary: 'Submit a draft claim' })
  @ApiParam({ name: 'id' })
  async submit(@Param('id') id: string, @CurrentUser() user: User) {
    const employeeId = await this.selfEmployeeId(user);
    return this.claimsService.submit(id, employeeId);
  }

  /**
   * Receipts previously had NO authorization check at all — any authenticated
   * user could read or write another employee's receipts by guessing a claim
   * id. Both routes now go through the same assertCanAccessClaim used by
   * findOne/timeline/settlement: self, HR/Finance/Admin, or the claimant's
   * direct manager.
   */
  @Post(':id/receipts')
  @UseInterceptors(FileInterceptor('file'))
  @ApiOperation({ summary: 'Attach a receipt to a claim' })
  @ApiParam({ name: 'id' })
  async uploadReceipt(
    @Param('id') id: string,
    @UploadedFile() file: Express.Multer.File,
    @CurrentUser() user: User,
  ) {
    const claim = await this.claimsService.findOne(id);
    await this.claimsService.assertCanAccessClaim(
      { id: user.id, role: user.role },
      claim,
    );
    return this.claimsService.uploadReceipt(id, file, user.id);
  }

  @Get(':id/receipts')
  @ApiOperation({ summary: 'Receipts attached to a claim' })
  @ApiParam({ name: 'id' })
  async listReceipts(@Param('id') id: string, @CurrentUser() user: User) {
    const claim = await this.claimsService.findOne(id);
    await this.claimsService.assertCanAccessClaim(
      { id: user.id, role: user.role },
      claim,
    );
    return this.claimsService.listReceipts(id);
  }

  @Patch(':id/resubmit')
  @ApiOperation({ summary: 'Resubmit a claim that was sent back for revision' })
  @ApiParam({ name: 'id' })
  async resubmit(
    @Param('id') id: string,
    @Body() dto: ReviseClaimDto,
    @CurrentUser() user: User,
  ) {
    const employeeId = await this.selfEmployeeId(user);
    return this.claimsService.resubmit(id, employeeId, dto);
  }

  @Patch(':id/withdraw')
  @ApiOperation({
    summary: 'Withdraw your own claim (only before any approver has acted)',
  })
  @ApiParam({ name: 'id' })
  async withdraw(@Param('id') id: string, @CurrentUser() user: User) {
    const employeeId = await this.selfEmployeeId(user);
    return this.claimsService.withdraw(id, employeeId);
  }

  // ── Reads ───────────────────────────────────────────────────────────────

  @Get('employee/:employeeId')
  @ApiOperation({
    summary:
      "Claims for one employee — your own, or your direct reports' if you are their manager, or org-wide if HR/Finance/Admin",
  })
  @ApiParam({ name: 'employeeId' })
  async findByEmployee(
    @Param('employeeId') employeeId: string,
    @CurrentUser() user: User,
  ) {
    await this.claimsService.assertCanAccessEmployeeClaims(
      { id: user.id, role: user.role },
      employeeId,
    );
    return this.claimsService.findByEmployee(employeeId);
  }

  @Get('employee/:employeeId/summary')
  @ApiOperation({
    summary: 'Claimed / pending / approved / settled totals for one employee',
  })
  @ApiParam({ name: 'employeeId' })
  async summary(
    @Param('employeeId') employeeId: string,
    @CurrentUser() user: User,
  ) {
    await this.claimsService.assertCanAccessEmployeeClaims(
      { id: user.id, role: user.role },
      employeeId,
    );
    return this.claimsService.employeeSummary(employeeId);
  }

  @Get('pending-for-me')
  @Roles(UserRole.MANAGER, UserRole.HR, UserRole.FINANCE, UserRole.ADMIN)
  @ApiOperation({
    summary:
      'Claims currently awaiting your decision — backs the approvals inbox',
  })
  pendingForMe(@CurrentUser('id') userId: string) {
    return this.claimsService.findPendingForApprover(userId);
  }

  @Get('policy-preview')
  @ApiOperation({
    summary:
      'Employee-safe preview of the policy that would apply (receipt required, required fields, amount limit) — drives the create-claim form, never locks anything',
  })
  previewPolicy(
    @Query('categoryId') categoryId: string,
    @Query('expenseDate') expenseDate: string,
  ) {
    return this.claimsService.previewPolicy(categoryId, expenseDate);
  }

  /**
   * A plain Manager's results are narrowed to their own direct reports
   * (resolveManagerScopeEmployeeIds) — they no longer see every employee's
   * claims org-wide. HR/Finance/Admin keep their existing, unrestricted
   * access.
   */
  @Get()
  @Roles(UserRole.MANAGER, UserRole.HR, UserRole.FINANCE, UserRole.ADMIN)
  @ApiOperation({
    summary:
      'All claims, filtered and paged (Manager scoped to direct reports; HR/Finance/Admin org-wide)',
  })
  async findAll(
    @CurrentUser() user: User,
    @Query('employeeId') employeeId?: string,
    @Query('categoryId') categoryId?: string,
    @Query('status') status?: ClaimStatus,
    @Query('financialTreatment') financialTreatment?: FinancialTreatment,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
  ) {
    const scopeEmployeeIds =
      await this.claimsService.resolveManagerScopeEmployeeIds({
        id: user.id,
        role: user.role,
      });
    return this.claimsService.findAll(
      {
        employeeId,
        categoryId,
        status,
        financialTreatment,
        from,
        to,
        scopeEmployeeIds: scopeEmployeeIds ?? undefined,
      },
      limit ? +limit : undefined,
      offset ? +offset : undefined,
    );
  }

  @Get(':id')
  @ApiOperation({ summary: 'One claim' })
  @ApiParam({ name: 'id' })
  async findOne(@Param('id') id: string, @CurrentUser() user: User) {
    const claim = await this.claimsService.findOne(id);
    await this.claimsService.assertCanAccessClaim(
      { id: user.id, role: user.role },
      claim,
    );
    return claim;
  }

  @Get(':id/timeline')
  @ApiOperation({ summary: 'Approval timeline for a claim' })
  @ApiParam({ name: 'id' })
  async timeline(@Param('id') id: string, @CurrentUser() user: User) {
    const claim = await this.claimsService.findOne(id);
    await this.claimsService.assertCanAccessClaim(
      { id: user.id, role: user.role },
      claim,
    );
    return this.claimsService.getTimeline(id);
  }

  @Get(':id/settlement')
  @ApiOperation({ summary: 'Settlement record for a claim' })
  @ApiParam({ name: 'id' })
  async settlement(@Param('id') id: string, @CurrentUser() user: User) {
    const claim = await this.claimsService.findOne(id);
    await this.claimsService.assertCanAccessClaim(
      { id: user.id, role: user.role },
      claim,
    );
    return this.claimsService.getSettlement(id);
  }

  // ── Manager / Finance / HR / Admin decisions ─────────────────────────────

  /**
   * The approver is always the authenticated caller — never a body field —
   * same reasoning as LeavesController.approve: taking it from the body would
   * let anyone attribute a decision to someone else. ClaimsService enforces
   * both that the caller isn't the claimant (self-approval, checked before
   * any role bypass) and that they're the actually-assigned approver (or
   * Admin).
   */
  @Patch(':id/decide')
  @Roles(UserRole.MANAGER, UserRole.HR, UserRole.FINANCE, UserRole.ADMIN)
  @SkipAudit()
  @ApiOperation({
    summary:
      'Approve, partially approve, reject, or request revision on a claim',
  })
  @ApiParam({ name: 'id' })
  decide(
    @Param('id') id: string,
    @Body() dto: DecideClaimDto,
    @CurrentUser() user: User,
  ) {
    return this.claimsService.decide(id, { id: user.id, role: user.role }, dto);
  }

  @Patch(':id/cancel')
  @Roles(UserRole.HR, UserRole.FINANCE, UserRole.ADMIN)
  @ApiOperation({
    summary:
      'Administratively cancel a claim (only before benefit consumption or settlement start)',
  })
  @ApiParam({ name: 'id' })
  adminCancel(
    @Param('id') id: string,
    @Body() dto: CancelClaimDto,
    @CurrentUser('id') userId: string,
  ) {
    return this.claimsService.adminCancel(id, userId, dto.reason ?? '');
  }

  @Patch(':id/settlement')
  @Roles(UserRole.FINANCE, UserRole.HR, UserRole.ADMIN)
  @ApiOperation({
    summary:
      'Advance a claim through settlement (payment/payroll processing -> reimbursed/settled)',
  })
  @ApiParam({ name: 'id' })
  processSettlement(
    @Param('id') id: string,
    @Body() dto: ProcessSettlementDto,
  ) {
    return this.claimsService.processSettlement(id, dto);
  }
}
