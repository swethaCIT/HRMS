import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { ClaimCategory } from './entities/claim-category.entity';
import { CreateClaimCategoryDto } from './dto/create-claim-category.dto';

@Injectable()
export class ClaimCategoriesService {
  constructor(
    @InjectRepository(ClaimCategory)
    private readonly categoryRepo: Repository<ClaimCategory>,
  ) {}

  findAll(includeInactive = false): Promise<ClaimCategory[]> {
    return this.categoryRepo.find({
      where: includeInactive ? {} : { active: true },
      order: { name: 'ASC' },
    });
  }

  async findOne(id: string): Promise<ClaimCategory> {
    const category = await this.categoryRepo.findOne({ where: { id } });
    if (!category) throw new NotFoundException('Claim category not found');
    return category;
  }

  async create(dto: CreateClaimCategoryDto): Promise<ClaimCategory> {
    const existing = await this.categoryRepo.findOne({
      where: { code: dto.code },
    });
    if (existing)
      throw new ConflictException(
        `A category with code "${dto.code}" already exists.`,
      );
    return this.categoryRepo.save(this.categoryRepo.create(dto));
  }

  async setActive(id: string, active: boolean): Promise<ClaimCategory> {
    const category = await this.findOne(id);
    category.active = active;
    return this.categoryRepo.save(category);
  }
}
