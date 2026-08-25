import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import { ClaimCategoriesService } from './claim-categories.service';
import { CreateClaimCategoryDto } from './dto/create-claim-category.dto';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { UserRole } from '../users/entities/user.entity';

@ApiTags('claim-categories')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('claim-categories')
export class ClaimCategoriesController {
  constructor(private readonly categoriesService: ClaimCategoriesService) {}

  @Get()
  @ApiOperation({
    summary:
      'List claim categories (active only, unless includeInactive=true for Admin/HR)',
  })
  findAll(@Query('includeInactive') includeInactive?: string) {
    return this.categoriesService.findAll(includeInactive === 'true');
  }

  @Post()
  @Roles(UserRole.ADMIN)
  @ApiOperation({ summary: 'Create a claim category (Admin)' })
  create(@Body() dto: CreateClaimCategoryDto) {
    return this.categoriesService.create(dto);
  }

  @Patch(':id/active')
  @Roles(UserRole.ADMIN)
  @ApiOperation({ summary: 'Activate/deactivate a category (Admin)' })
  @ApiParam({ name: 'id' })
  setActive(@Param('id') id: string, @Body('active') active: boolean) {
    return this.categoriesService.setActive(id, active);
  }
}
