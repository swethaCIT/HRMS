import {
  ForbiddenException,
  Injectable,
  NotFoundException,
  Logger,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import {
  Regularization,
  RegularizationStatus,
} from './entities/regularization.entity';
import { CreateRegularizationDto } from './dto/create-regularization.dto';
import { NotificationsService } from '../notifications/notifications.service';
import { NotificationType } from '../notifications/entities/notification.entity';
import { MailService } from '../mail/mail.service';
import { UsersService } from '../users/users.service';
import { User, UserRole } from '../users/entities/user.entity';
import { Employee } from '../employees/entities/employee.entity';

export interface RegularizationActor {
  id: string;
  role?: UserRole;
}

@Injectable()
export class RegularizationsService {
  private readonly logger = new Logger(RegularizationsService.name);

  constructor(
    @InjectRepository(Regularization)
    private readonly regRepo: Repository<Regularization>,
    @InjectRepository(Employee)
    private readonly employeeRepo: Repository<Employee>,
    private readonly notifications: NotificationsService,
    private readonly mail: MailService,
    private readonly users: UsersService,
  ) {}

  private fmtDate(d: Date | string): string {
    return new Date(d).toISOString().slice(0, 10);
  }

  private fmtTime(d?: Date | string | null): string {
    if (!d) return '—';
    return new Date(d).toLocaleTimeString('en-GB', {
      hour: '2-digit',
      minute: '2-digit',
    });
  }

  async create(dto: CreateRegularizationDto): Promise<Regularization> {
    const reg = this.regRepo.create({
      employee: { id: dto.employeeId },
      date: new Date(dto.date),
      requestedCheckIn: dto.requestedCheckIn
        ? new Date(dto.requestedCheckIn)
        : undefined,
      requestedCheckOut: dto.requestedCheckOut
        ? new Date(dto.requestedCheckOut)
        : undefined,
      reason: dto.reason,
    });
    const saved = await this.regRepo.save(reg);
    void this.notifyApplied(saved.id);
    return saved;
  }

  /**
   * Scoped to what `actor` may actually decide on (backs the approvals
   * inbox): a manager sees their direct reports' corrections, an admin sees
   * corrections filed by managers/HR/admins — not each other's.
   */
  async findAll(
    actor: RegularizationActor,
    actorEmployeeId: string | null,
  ): Promise<Regularization[]> {
    const all = await this.regRepo.find({
      relations: { employee: { user: true } },
      order: { createdAt: 'DESC' },
    });
    return all.filter((reg) => this.canDecide(reg, actor, actorEmployeeId));
  }

  findByEmployee(employeeId: string): Promise<Regularization[]> {
    return this.regRepo.find({
      where: { employee: { id: employeeId } },
      order: { createdAt: 'DESC' },
    });
  }

  /**
   * Who may decide on `reg`: an employee's own correction is decided by their
   * direct manager only; a manager's or HR's own correction escalates to
   * admin. Neither HR nor admin has a say in an ordinary employee's request.
   */
  private canDecide(
    reg: Regularization,
    actor: RegularizationActor,
    actorEmployeeId: string | null,
  ): boolean {
    const applicantRole = reg.employee?.user?.role;
    if (applicantRole === UserRole.EMPLOYEE) {
      return (
        actor.role === UserRole.MANAGER &&
        !!actorEmployeeId &&
        reg.employee?.managerId === actorEmployeeId
      );
    }
    return actor.role === UserRole.ADMIN;
  }

  private assertCanDecide(
    reg: Regularization,
    actor: RegularizationActor,
    actorEmployeeId: string | null,
  ): void {
    if (this.canDecide(reg, actor, actorEmployeeId)) return;
    const applicantRole = reg.employee?.user?.role;
    throw new ForbiddenException(
      applicantRole === UserRole.EMPLOYEE
        ? "Only this employee's manager can approve or reject this correction."
        : 'Only an admin can approve or reject this correction.',
    );
  }

  async approve(
    id: string,
    actor: RegularizationActor,
    actorEmployeeId: string | null,
  ): Promise<Regularization> {
    const reg = await this.regRepo.findOne({
      where: { id },
      relations: { employee: { user: true } },
    });
    if (!reg) throw new NotFoundException('Regularization request not found');
    this.assertCanDecide(reg, actor, actorEmployeeId);
    reg.status = RegularizationStatus.APPROVED;
    reg.approvedById = actor.id;
    reg.decidedAt = new Date();
    const saved = await this.regRepo.save(reg);
    void this.notify(
      reg,
      'Regularization approved',
      `Your attendance correction for ${this.fmtDate(reg.date)} has been approved.`,
    );
    return saved;
  }

  async reject(
    id: string,
    reason: string | undefined,
    actor: RegularizationActor,
    actorEmployeeId: string | null,
  ): Promise<Regularization> {
    const reg = await this.regRepo.findOne({
      where: { id },
      relations: { employee: { user: true } },
    });
    if (!reg) throw new NotFoundException('Regularization request not found');
    this.assertCanDecide(reg, actor, actorEmployeeId);
    reg.status = RegularizationStatus.REJECTED;
    reg.decidedAt = new Date();
    reg.decisionNote = reason ?? '';
    const saved = await this.regRepo.save(reg);
    void this.notify(
      reg,
      'Regularization rejected',
      `Your attendance correction for ${this.fmtDate(reg.date)} has been rejected.` +
        (reason ? ` Reason: ${reason}` : ''),
    );
    return saved;
  }

  /** Notify the employee who submitted the request. Never breaks approve/reject. */
  private async notify(
    reg: Regularization,
    title: string,
    body: string,
  ): Promise<void> {
    try {
      const user = reg.employee?.user;
      if (!user?.id) return;
      await this.notifications.createForUser(
        user.id,
        title,
        body,
        NotificationType.SYSTEM,
      );
      if (user.email) await this.mail.send(user.email, title, body);
      if (user.expoPushToken)
        await this.notifications.sendToDevice(user.expoPushToken, title, body, {
          type: 'regularization',
          regularizationId: reg.id,
        });
    } catch (err: any) {
      this.logger.error(
        `Failed to notify on regularization decision: ${err?.message}`,
      );
    }
  }

  /**
   * Who gets the "new request pending approval" notice for `employee`'s
   * correction — mirrors `canDecide`: their direct manager, or every admin
   * when the applicant is themselves a manager/HR/admin.
   */
  private async resolveApprovers(employee: {
    managerId?: string;
    user?: { role?: UserRole };
  }): Promise<User[]> {
    if (employee.user?.role === UserRole.EMPLOYEE) {
      if (!employee.managerId) return [];
      const manager = await this.employeeRepo.findOne({
        where: { id: employee.managerId },
        relations: { user: true },
      });
      return manager?.user ? [manager.user] : [];
    }
    return this.users.findApprovers([UserRole.ADMIN]);
  }

  /** Email the applicant a confirmation and alert whoever can decide it of the new request. */
  private async notifyApplied(regId: string): Promise<void> {
    try {
      const reg = await this.regRepo.findOne({
        where: { id: regId },
        relations: { employee: { user: true } },
      });
      if (!reg?.employee) return;
      const applicantName =
        `${reg.employee.firstName ?? ''} ${reg.employee.lastName ?? ''}`.trim() ||
        'An employee';
      const when = this.fmtDate(reg.date);
      const times = `check-in ${this.fmtTime(reg.requestedCheckIn)} · check-out ${this.fmtTime(reg.requestedCheckOut)}`;

      const applicantUser = reg.employee.user;
      const applicantSubject = 'Regularization request submitted';
      const applicantBody = `Your attendance correction for ${when} (${times}) has been submitted and is pending approval.`;
      if (applicantUser?.email)
        await this.mail.send(
          applicantUser.email,
          applicantSubject,
          applicantBody,
        );
      if (applicantUser?.expoPushToken)
        await this.notifications.sendToDevice(
          applicantUser.expoPushToken,
          applicantSubject,
          applicantBody,
          { type: 'regularization', regularizationId: reg.id },
        );

      const approvers = await this.resolveApprovers(reg.employee);
      const approverSubject = 'New regularization request pending approval';
      const approverBody = `${applicantName} requested an attendance correction for ${when} (${times}). Review it in the Approvals inbox.`;
      await Promise.all(
        approvers.map((a) =>
          this.mail.send(a.email, approverSubject, approverBody),
        ),
      );
      const approverTokens = approvers
        .map((a) => a.expoPushToken)
        .filter((t): t is string => !!t);
      await this.notifications.sendToMultiple(
        approverTokens,
        approverSubject,
        approverBody,
        { type: 'regularization', regularizationId: reg.id },
      );
    } catch (err: any) {
      this.logger.error(
        `Failed to send regularization-applied email: ${err?.message}`,
      );
    }
  }
}
