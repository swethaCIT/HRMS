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
import { User, UserRole } from '../users/entities/user.entity';
import { Employee } from '../employees/entities/employee.entity';
import { AddFinanceMemberDto } from './dto/decide-expense-claim.dto';

/**
 * Who reviews which project's expense claims.
 *
 * The roster lives here so both sides of the feature read it from one place:
 * the claim service asks "who should be notified / who may decide this?", and
 * the admin screens ask "who is on this project's finance team?".
 */
@Injectable()
export class FinanceTeamService {
  private readonly logger = new Logger(FinanceTeamService.name);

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

  /** The finance roster for one project, primary owner first. */
  list(projectId: string): Promise<ProjectFinanceMember[]> {
    return this.memberRepo.find({
      where: { projectId },
      order: { isPrimary: 'DESC', createdAt: 'ASC' },
    });
  }

  /** Every project a finance user is assigned to — the scope of their inbox. */
  async projectIdsFor(userId: string): Promise<string[]> {
    const rows = await this.memberRepo.find({
      where: { userId },
      select: { projectId: true },
    });
    return rows.map((r) => r.projectId);
  }

  /** True when this finance user owns claims on this project. */
  async isAssigned(userId: string, projectId: string): Promise<boolean> {
    const count = await this.memberRepo.count({ where: { userId, projectId } });
    return count > 0;
  }

  /**
   * The users to notify about a claim on `projectId`, and the set allowed to
   * decide it.
   *
   * The fallback matters more than the happy path. If a project has no finance
   * member assigned — nobody got round to it, or the project is new — the naive
   * answer is an empty list, and the claim then sits in a queue that literally
   * nobody can see while the claimant waits on a refund. So an unassigned
   * project falls back to every active finance user, and the caller marks the
   * notification as unrouted so it is visible as a configuration gap rather
   * than as silence.
   */
  async reviewersFor(
    projectId: string,
  ): Promise<{ users: User[]; routed: boolean }> {
    const members = await this.list(projectId);
    if (members.length) {
      const users = await this.userRepo.find({
        where: members.map((m) => ({ id: m.userId, isActive: true })),
      });
      if (users.length) return { users, routed: true };
      // Rows exist but every one of them is deactivated — same practical
      // problem as no roster at all, so take the fallback rather than
      // reporting a team that cannot act.
      this.logger.warn(
        `Project ${projectId} finance roster has ${members.length} member(s), none active — falling back to all finance users`,
      );
    }
    const all = await this.userRepo.find({
      where: { role: UserRole.FINANCE, isActive: true },
    });
    return { users: all, routed: false };
  }

  /**
   * May `user` act on a claim belonging to `projectId`?
   *
   * Admin always may — someone has to be able to unstick a claim when a finance
   * member leaves mid-review. A finance user may only act on their own
   * projects, EXCEPT when the project has no roster at all: in that case every
   * finance user can, which is the decision side of the same fallback
   * `reviewersFor` makes. Without that, a fallback-notified reviewer would be
   * told to review a claim and then be refused when they tried.
   */
  async canDecide(
    user: { id: string; role?: UserRole | string },
    projectId: string,
  ): Promise<boolean> {
    if (user.role === UserRole.ADMIN) return true;
    if (user.role !== UserRole.FINANCE) return false;
    if (await this.isAssigned(user.id, projectId)) return true;
    return (await this.memberRepo.count({ where: { projectId } })) === 0;
  }

  /** Assign a finance user to a project (admin action). */
  async add(
    projectId: string,
    dto: AddFinanceMemberDto,
    actor: { id: string; email?: string },
  ): Promise<ProjectFinanceMember> {
    const project = await this.projectRepo.findOne({ where: { id: projectId } });
    if (!project) throw new NotFoundException('Project not found');

    const user = await this.userRepo.findOne({ where: { id: dto.userId } });
    if (!user) throw new NotFoundException('User not found');
    // Guarded rather than assumed: assigning a non-finance user here would hand
    // them the payout-details endpoint for this project, which is the one thing
    // the role split exists to prevent.
    if (user.role !== UserRole.FINANCE) {
      throw new BadRequestException(
        'Only a user with the finance role can be added to a project finance team.',
      );
    }
    if (!user.isActive) {
      throw new BadRequestException('That finance user is deactivated.');
    }

    const existing = await this.memberRepo.findOne({
      where: { projectId, userId: dto.userId },
    });
    if (existing) {
      // Idempotent on re-add, but still honour a promotion to primary — the
      // alternative is a 409 that forces the caller to remove and re-add just
      // to change one flag.
      if (dto.isPrimary && !existing.isPrimary) {
        await this.demoteCurrentPrimary(projectId);
        existing.isPrimary = true;
        return this.memberRepo.save(existing);
      }
      return existing;
    }

    if (dto.isPrimary) await this.demoteCurrentPrimary(projectId);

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
        // The first person on an empty roster becomes the owner by default —
        // otherwise the common case (assign exactly one finance person) leaves
        // the project with a reviewer but no named owner.
        isPrimary: dto.isPrimary ?? !(await this.hasAnyPrimary(projectId)),
        addedById: actor.id,
        addedByName: actor.email ?? null,
      }),
    );
  }

  private async hasAnyPrimary(projectId: string): Promise<boolean> {
    return (
      (await this.memberRepo.count({ where: { projectId, isPrimary: true } })) >
      0
    );
  }

  private async demoteCurrentPrimary(projectId: string): Promise<void> {
    await this.memberRepo.update({ projectId, isPrimary: true }, { isPrimary: false });
  }

  /** Remove a finance user from a project (admin action). */
  async remove(
    projectId: string,
    userId: string,
  ): Promise<{ removed: true; userId: string }> {
    const member = await this.memberRepo.findOne({
      where: { projectId, userId },
    });
    if (!member) throw new NotFoundException('That user is not on this finance team');
    await this.memberRepo.remove(member);
    return { removed: true, userId };
  }

  /** Every finance user, for the admin picker. */
  financeUsers(): Promise<User[]> {
    return this.userRepo.find({
      where: { role: UserRole.FINANCE, isActive: true },
      order: { email: 'ASC' },
    });
  }
}
