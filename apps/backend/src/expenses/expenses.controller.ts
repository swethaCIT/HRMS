import {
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
  ApiBody,
  ApiConsumes,
  ApiForbiddenResponse,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import { ExpensesService, ExpenseActor } from './expenses.service';
import { CreateExpenseClaimDto } from './dto/create-expense-claim.dto';
import {
  ApproveExpenseClaimDto,
  CancelExpenseClaimDto,
  MarkPaidDto,
  RejectExpenseClaimDto,
  RequestInfoDto,
} from './dto/decide-expense-claim.dto';
import { ExpenseClaimStatus } from './entities/expense-claim.entity';
import { ExpenseAttachmentKind } from './entities/expense-attachment.entity';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { User, UserRole } from '../users/entities/user.entity';

/**
 * Expense reimbursement.
 *
 * Raising a claim is open to any signed-in user — anyone can be out of pocket
 * for a client trip. Deciding one is finance/admin, and narrowed again inside
 * the service to the finance members of the claim's own project, so the
 * `@Roles` guard here is the outer fence rather than the whole rule.
 */
@ApiTags('expense-claims')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('expense-claims')
export class ExpensesController {
  constructor(private readonly expenses: ExpensesService) {}

  private actor(user: User): ExpenseActor {
    return { id: user.id, role: user.role, email: user.email };
  }

  @Post()
  @ApiOperation({
    summary: 'Raise a reimbursement claim',
    description:
      'Any signed-in user. Routes to the finance team of the project given in `projectId`.',
  })
  create(@Body() dto: CreateExpenseClaimDto, @CurrentUser() user: User) {
    return this.expenses.create(dto, this.actor(user));
  }

  @Get('mine')
  @ApiOperation({ summary: 'Claims I raised' })
  findMine(@CurrentUser() user: User) {
    return this.expenses.findMine(this.actor(user));
  }

  /**
   * The finance queue. Listed before `:id` so "inbox" is not parsed as a claim
   * id — Nest matches routes in declaration order.
   */
  @Get('inbox')
  @Roles(UserRole.FINANCE, UserRole.ADMIN)
  @ApiOperation({
    summary: 'Claims awaiting my finance team (finance/admin)',
    description:
      'Scoped to the projects you are assigned to; admin sees every project.',
  })
  @ApiQuery({ name: 'status', enum: ExpenseClaimStatus, required: false })
  @ApiQuery({ name: 'limit', required: false })
  @ApiQuery({ name: 'offset', required: false })
  inbox(
    @CurrentUser() user: User,
    @Query('status') status?: ExpenseClaimStatus,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
  ) {
    return this.expenses.inbox(
      this.actor(user),
      status,
      limit ? +limit : undefined,
      offset ? +offset : undefined,
    );
  }

  @Get('summary')
  @Roles(UserRole.FINANCE, UserRole.ADMIN)
  @ApiOperation({ summary: 'Claim counts and totals by status (finance/admin)' })
  summary(@CurrentUser() user: User) {
    return this.expenses.summary(this.actor(user));
  }

  @Get(':id')
  @ApiOperation({ summary: 'One claim' })
  @ApiParam({ name: 'id' })
  @ApiForbiddenResponse({ description: 'Not your claim, and not your project' })
  findOne(@Param('id') id: string, @CurrentUser() user: User) {
    return this.expenses.findOne(id, this.actor(user));
  }

  @Get(':id/history')
  @ApiOperation({ summary: 'What has happened to this claim' })
  @ApiParam({ name: 'id' })
  history(@Param('id') id: string, @CurrentUser() user: User) {
    return this.expenses.history(id, this.actor(user));
  }

  @Get(':id/attachments')
  @ApiOperation({
    summary: 'Bills and bank statements, with short-lived download links',
  })
  @ApiParam({ name: 'id' })
  attachments(@Param('id') id: string, @CurrentUser() user: User) {
    return this.expenses.attachments(id, this.actor(user));
  }

  @Post(':id/attachments')
  @UseInterceptors(FileInterceptor('file'))
  @ApiConsumes('multipart/form-data')
  @ApiOperation({
    summary: 'Attach a bill or bank statement (claimant only)',
    description:
      'Attaching to a claim finance sent back also puts it straight into their pending queue again.',
  })
  @ApiParam({ name: 'id' })
  @ApiBody({
    schema: {
      type: 'object',
      required: ['file', 'kind'],
      properties: {
        file: { type: 'string', format: 'binary' },
        kind: { type: 'string', enum: Object.values(ExpenseAttachmentKind) },
      },
    },
  })
  upload(
    @Param('id') id: string,
    @UploadedFile() file: Express.Multer.File,
    // Read off the multipart body rather than through a DTO: the global
    // ValidationPipe does not apply to a multipart field, so the enum is
    // narrowed here instead of being trusted.
    @Body('kind') kind: string,
    @CurrentUser() user: User,
  ) {
    const parsed = Object.values(ExpenseAttachmentKind).includes(
      kind as ExpenseAttachmentKind,
    )
      ? (kind as ExpenseAttachmentKind)
      : ExpenseAttachmentKind.OTHER;
    return this.expenses.addAttachment(id, file, parsed, this.actor(user));
  }

  /** The full account number, for making the transfer. Audit-logged. */
  @Get(':id/payout-details')
  @Roles(UserRole.FINANCE, UserRole.ADMIN)
  @ApiOperation({
    summary: 'Full bank/UPI details for an approved claim (finance/admin)',
    description:
      'Reading this is recorded on the claim history. Only available once approved.',
  })
  @ApiParam({ name: 'id' })
  payoutDetails(@Param('id') id: string, @CurrentUser() user: User) {
    return this.expenses.payoutDetails(id, this.actor(user));
  }

  @Patch(':id/approve')
  @Roles(UserRole.FINANCE, UserRole.ADMIN)
  @ApiOperation({ summary: 'Approve a claim (project finance team)' })
  @ApiParam({ name: 'id' })
  approve(
    @Param('id') id: string,
    @Body() dto: ApproveExpenseClaimDto,
    @CurrentUser() user: User,
  ) {
    return this.expenses.approve(id, dto, this.actor(user));
  }

  @Patch(':id/reject')
  @Roles(UserRole.FINANCE, UserRole.ADMIN)
  @ApiOperation({ summary: 'Reject a claim, with a reason (project finance team)' })
  @ApiParam({ name: 'id' })
  reject(
    @Param('id') id: string,
    @Body() dto: RejectExpenseClaimDto,
    @CurrentUser() user: User,
  ) {
    return this.expenses.reject(id, dto, this.actor(user));
  }

  @Patch(':id/request-info')
  @Roles(UserRole.FINANCE, UserRole.ADMIN)
  @ApiOperation({ summary: 'Send a claim back for better evidence' })
  @ApiParam({ name: 'id' })
  requestInfo(
    @Param('id') id: string,
    @Body() dto: RequestInfoDto,
    @CurrentUser() user: User,
  ) {
    return this.expenses.requestInfo(id, dto, this.actor(user));
  }

  @Patch(':id/mark-paid')
  @Roles(UserRole.FINANCE, UserRole.ADMIN)
  @ApiOperation({
    summary: 'Record the transfer (project finance team)',
    description: 'Only an approved claim can be paid. The reference is required.',
  })
  @ApiParam({ name: 'id' })
  markPaid(
    @Param('id') id: string,
    @Body() dto: MarkPaidDto,
    @CurrentUser() user: User,
  ) {
    return this.expenses.markPaid(id, dto, this.actor(user));
  }

  @Patch(':id/cancel')
  @ApiOperation({ summary: 'Withdraw a claim you raised' })
  @ApiParam({ name: 'id' })
  @ApiForbiddenResponse({ description: 'Not your claim' })
  cancel(
    @Param('id') id: string,
    @Body() dto: CancelExpenseClaimDto,
    @CurrentUser() user: User,
  ) {
    return this.expenses.cancel(id, dto, this.actor(user));
  }
}
