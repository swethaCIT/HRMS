import { Employee } from './entities/employee.entity';
import { UserRole } from '../users/entities/user.entity';

/**
 * What a colleague is allowed to see about you.
 *
 * `GET /employees` used to return the full row to every signed-in user, so any
 * employee could read every colleague's PAN, UAN, bank name, bank last-4, date
 * of birth, home address, personal email and emergency contact number. That is
 * an HR record dump, not a staff directory — and combined with self-service
 * registration it was reachable by anyone who could talk to the API.
 *
 * These are the fields that make the app's directory, pickers, team screens and
 * org chart work. Everything omitted is either a government identifier, a
 * financial detail, or a home/next-of-kin contact.
 */
const DIRECTORY_FIELDS = [
  'id',
  'employeeId',
  'firstName',
  'lastName',
  'designation',
  'department',
  'grade',
  'workLocation',
  'workMode',
  'employmentType',
  'status',
  'avatarUrl',
  'managerId',
  'reportingManager',
  'dateOfJoining',
  // Work contact details. Deliberately kept: the team screens show them, and a
  // colleague's desk phone is not the same class of data as their home address.
  'phone',
  'createdAt',
  'updatedAt',
] as const;

/** Roles that legitimately need the complete record. */
const FULL_ACCESS_ROLES: string[] = [UserRole.HR, UserRole.ADMIN];

export type DirectoryEmployee = Partial<Employee> & { user?: unknown };

/** Strip an employee down to what a colleague may see. */
export function toDirectoryEntry(employee: Employee): DirectoryEmployee {
  const out: Record<string, unknown> = {};
  for (const field of DIRECTORY_FIELDS) {
    if (field in employee)
      out[field] = (employee as unknown as Record<string, unknown>)[field];
  }
  // The linked user carries the work email and role, which the pickers need to
  // resolve a person to an account. It carries no PII beyond that.
  const user = (employee as unknown as { user?: Record<string, unknown> }).user;
  if (user) {
    out.user = {
      id: user.id,
      email: user.email,
      role: user.role,
      isActive: user.isActive,
    };
  }
  return out;
}

/**
 * The signed-in caller, as the JWT strategy resolves it: a User row. There is
 * no employeeId on the token, so "is this me?" is answered through the
 * employee's linked user id.
 */
export interface Viewer {
  id?: string;
  role?: string;
}

/**
 * Decide, per record, whether the caller gets everything or the directory view.
 * HR and Admin see everything; everyone else sees the full record only for
 * their own.
 */
export function visibleEmployee(
  employee: Employee,
  viewer: Viewer | undefined,
): DirectoryEmployee {
  const privileged = !!viewer?.role && FULL_ACCESS_ROLES.includes(viewer.role);
  const isSelf =
    !!viewer?.id &&
    (employee as unknown as { user?: { id?: string } }).user?.id === viewer.id;
  return privileged || isSelf ? employee : toDirectoryEntry(employee);
}

export function visibleEmployees(
  employees: Employee[],
  viewer: Viewer | undefined,
): DirectoryEmployee[] {
  return employees.map((e) => visibleEmployee(e, viewer));
}
