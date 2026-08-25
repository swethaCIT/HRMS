import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { ProjectFinanceMember } from './entities/project-finance-member.entity';
import { Project } from '../projects/entities/project.entity';
import { Employee } from '../employees/entities/employee.entity';
import { User, UserRole } from '../users/entities/user.entity';

/** One assignment request. Admin-only at the controller. */
export interface AssignFinanceMember {
  userId: string;
  isPrimary?: boolean;
}

/**
 * Which finance users own which project's claims.
 *
 * Read by ApprovalRoutingService to answer "who should decide this claim?", and
 * by the admin screens to answer "who covers this project?". Kept as its own
 * service so those two callers share one definition of the roster rather than
 * each growing their own query.
 */
@Injectable()
export class ProjectFinanceTeamService {
  private readonly logger = new Logger(ProjectFinanceTeamService.name);

  constructor(
    @InjectRepository(ProjectFinanceMember)
    private readonly memberRepo: Repository<ProjectFinanceMember>,
    @InjectRepository(Project)
    private readonly projectRepo: Repository<Project>,
    @InjectRepository(User)
    private readonly userRepo: Repository<User>,
    @InjectRepository(Employee)
    private readonly employeeRepo: Repository<Employee>,
  ) {}

  /** The roster for one project, approver-of-record first. */
  list(projectId: string): Promise<ProjectFinanceMember[]> {
    return this.memberRepo.find({
      where: { projectId },
      order: { isPrimary: 'DESC', createdAt: 'ASC' },
    });
  }

  /** Every project a finance user owns — the scope of their queue. */
  async projectIdsFor(userId: string): Promise<string[]> {
    const rows = await this.memberRepo.find({
      where: { userId },
      select: { projectId: true },
    });
    return rows.map((r) => r.projectId);
  }

  async isAssigned(userId: string, projectId: string): Promise<boolean> {
    return (await this.memberRepo.count({ where: { userId, projectId } })) > 0;
  }

  /** True when nobody owns this project — the caller decides how to escalate. */
  async isUnrostered(projectId: string): Promise<boolean> {
    return (await this.memberRepo.count({ where: { projectId } })) === 0;
  }

  /**
   * The finance user who should decide a claim on `projectId`, skipping
   * `excludeUserId` (the claimant — self-approval must stay impossible even
   * when the claimant happens to own the project's finance).
   *
   * Prefers the approver-of-record, then any other assigned member. Returns
   * null when the project has no usable roster, which lets the caller fall
   * through to the existing role-pool and Admin escalation rather than
   * inventing a second escalation path here.
   */
  async approverFor(
    projectId: string | null | undefined,
    excludeUserId?: string,
  ): Promise<string | null> {
    if (!projectId) return null;
    const roster = await this.list(projectId);
    if (!roster.length) return null;

    const candidateIds = roster
      .map((m) => m.userId)
      .filter((id) => id !== excludeUserId);
    if (!candidateIds.length) return null;

    // Only active users: an assignment left behind by a departed analyst must
    // not silently become the approver-of-record for a live claim.
    const active = await this.userRepo.find({
      where: candidateIds.map((id) => ({ id, isActive: true })),
    });
    if (!active.length) {
      this.logger.warn(
        `Project ${projectId} finance roster has ${roster.length} member(s), none active — falling through to the role pool`,
      );
      return null;
    }

    const activeIds = new Set(active.map((u) => u.id));
    const primary = roster.find((m) => m.isPrimary && activeIds.has(m.userId));
    return primary?.userId ?? active[0].id;
  }

  /** Assign a finance user to a project. */
  async add(
    projectId: string,
    dto: AssignFinanceMember,
    actor: { id: string; email?: string },
  ): Promise<ProjectFinanceMember> {
    const project = await this.projectRepo.findOne({ where: { id: projectId } });
    if (!project) throw new NotFoundException('Project not found');

    const user = await this.userRepo.findOne({ where: { id: dto.userId } });
    if (!user) throw new NotFoundException('User not found');
    // Guarded rather than assumed: a non-finance user on this roster would
    // become an approver-of-record for money, which is the one thing the role
    // split exists to prevent.
    if (user.role !== UserRole.FINANCE) {
      throw new BadRequestException(
        'Only a user with the finance role can own a project’s claims.',
      );
    }
    if (!user.isActive) {
      throw new BadRequestException('That finance user is deactivated.');
    }

    const existing = await this.memberRepo.findOne({
      where: { projectId, userId: dto.userId },
    });
    if (existing) {
      // Idempotent on re-add, but still honour a promotion — otherwise changing
      // one flag would mean removing and re-adding.
      if (dto.isPrimary && !existing.isPrimary) {
        await this.demotePrimary(projectId);
        existing.isPrimary = true;
        return this.memberRepo.save(existing);
      }
      return existing;
    }

    if (dto.isPrimary) await this.demotePrimary(projectId);
    const hasPrimary =
      (await this.memberRepo.count({ where: { projectId, isPrimary: true } })) >
      0;

    const employee = await this.employeeRepo
      .findOne({ where: { user: { id: user.id } } })
      .catch(() => null);

    return this.memberRepo.save(
      this.memberRepo.create({
        projectId,
        projectName: project.name,
        userId: user.id,
        email: user.email,
        name: employee
          ? `${employee.firstName} ${employee.lastName}`.trim()
          : user.email,
        // The first person onto an empty roster becomes the owner by default,
        // so the common case (assign one analyst) does not leave the project
        // with a reviewer but no approver-of-record.
        isPrimary: dto.isPrimary ?? !hasPrimary,
        addedById: actor.id,
        addedByName: actor.email ?? null,
      }),
    );
  }

  private async demotePrimary(projectId: string): Promise<void> {
    await this.memberRepo.update(
      { projectId, isPrimary: true },
      { isPrimary: false },
    );
  }

  async remove(
    projectId: string,
    userId: string,
  ): Promise<{ removed: true; userId: string }> {
    const member = await this.memberRepo.findOne({
      where: { projectId, userId },
    });
    if (!member) {
      throw new NotFoundException('That user does not own this project’s claims');
    }
    await this.memberRepo.remove(member);
    return { removed: true, userId };
  }

  /** Every active finance user, for the admin picker. */
  financeUsers(): Promise<User[]> {
    return this.userRepo.find({
      where: { role: UserRole.FINANCE, isActive: true },
      order: { email: 'ASC' },
    });
  }
}
