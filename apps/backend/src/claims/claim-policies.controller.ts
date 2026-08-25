import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import { ClaimPoliciesService } from './claim-policies.service';
import { CreateClaimPolicyDto } from './dto/create-claim-policy.dto';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { UserRole } from '../users/entities/user.entity';

/** Policy configuration is Admin-only — financial treatment, CTC impact and payroll treatment are internal HR/Finance/Admin decisions the employee never sets. */
@ApiTags('claim-policies')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.ADMIN)
@Controller('claim-policies')
export class ClaimPoliciesController {
  constructor(private readonly policiesService: ClaimPoliciesService) {}

  @Get('category/:categoryId')
  @ApiOperation({ summary: 'All policy versions for a category, newest first' })
  @ApiParam({ name: 'categoryId' })
  findByCategory(@Param('categoryId') categoryId: string) {
    return this.policiesService.findByCategory(categoryId);
  }

  @Get(':id')
  @ApiOperation({ summary: 'One policy version' })
  @ApiParam({ name: 'id' })
  findOne(@Param('id') id: string) {
    return this.policiesService.findOne(id);
  }

  @Post()
  @ApiOperation({
    summary:
      'Create a new policy version for a category (rejected if it overlaps an existing active version)',
  })
  create(@Body() dto: CreateClaimPolicyDto, @CurrentUser('id') userId: string) {
    return this.policiesService.create(dto, userId);
  }

  @Patch(':id/deactivate')
  @ApiOperation({ summary: 'Deactivate a policy version' })
  @ApiParam({ name: 'id' })
  deactivate(@Param('id') id: string) {
    return this.policiesService.deactivate(id);
  }
}
